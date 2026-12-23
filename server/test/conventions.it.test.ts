import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ChatMessage, ConventionsOverview, Review } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns } from './helpers/runs.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockEmbedder, MockGitClient, MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { INJECTION_SCHEMA_NAME } from '../src/modules/skills/constants.js';

const hasDocker = await dockerAvailable();
const describeIfDocker = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[conventions] Docker not available — skipping integration tests.');
}

/**
 * Conventions against a real Postgres and a real clone folder: files are chosen
 * by the real `repoIntel.getConventionSamples` from `file_rank`. Only the model
 * is a mock.
 */

const CLONE_FILES: Record<string, string> = {
  'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
  'src/api.ts': 'export const load = async () => {\n  return await http.get("/items");\n};\n',
  'src/store.ts': 'export const useStore = createStore(initialState);\n',
  'src/api.test.ts': 'it("loads", async () => {});\n',
};

const ASYNC_RULE = {
  rule: 'Use async/await for requests',
  category: 'async code',
  evidence_path: 'src/api.ts',
  evidence_snippet: 'return await http.get("/items");',
  confidence: 0.9,
};
const STORE_RULE = {
  rule: 'Create stores with createStore',
  category: 'state',
  evidence_path: 'src/store.ts',
  evidence_snippet: 'export const useStore = createStore(initialState);',
  confidence: 0.5,
};
const INVENTED_RULE = { ...ASYNC_RULE, rule: 'Invented', evidence_snippet: 'return axios.request(config);' };

const EMPTY_REVIEW: Review = { verdict: 'approve', summary: 'Looks fine.', score: 90, findings: [] };

const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  retries: 3,
   redisUrl: x,`;

describeIfDocker('conventions (Testcontainers pg)', () => {
  let pg: PgFixture;
  let app: FastifyInstance;
  let llm: MockLLMProvider;
  let modelAnswer: { conventions: unknown };
  let workspaceId: string;
  let otherWorkspaceId: string;
  let cloneRoot: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [workspace] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = workspace!.id;
    const [otherWorkspace] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    otherWorkspaceId = otherWorkspace!.id;

    cloneRoot = await mkdtemp(join(tmpdir(), 'devdigest-conventions-'));
    for (const [path, text] of Object.entries(CLONE_FILES)) {
      await mkdir(dirname(join(cloneRoot, path)), { recursive: true });
      await writeFile(join(cloneRoot, path), text);
    }

    const structuredBySchema: Record<string, unknown> = {};
    llm = new MockLLMProvider('openai', { structured: EMPTY_REVIEW, structuredBySchema });
    Object.defineProperty(structuredBySchema, 'ConventionExtraction', {
      get: () => {
        return modelAnswer;
      },
    });
    // Creating a skill runs the injection check, which uses OpenRouter by default. Its own mock
    // keeps the check off the network and leaves `llm.calls` to the scan and the review.
    const injectionLlm = new MockLLMProvider('openrouter', {
      structuredBySchema: { [INJECTION_SCHEMA_NAME]: { verdict: 'clean', findings: [] } },
    });

    app = await buildApp({
      config: loadConfig({ ...process.env, NODE_ENV: 'test', REPO_INTEL_ENABLED: 'true' } as NodeJS.ProcessEnv),
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        github: new MockGitHubClient(),
        llm: { openai: llm, openrouter: injectionLlm },
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    await pg?.stop();
    if (cloneRoot) {
      await rm(cloneRoot, { recursive: true, force: true });
    }
  });

  beforeEach(() => {
    llm.calls = [];
    modelAnswer = { conventions: [STORE_RULE, ASYNC_RULE, INVENTED_RULE] };
  });

  /** A cloned and indexed repo. The test file ranks highest, so only the real filter keeps it out. */
  async function insertRepo(options: { workspace?: string; isIndexed?: boolean } = {}): Promise<string> {
    const name = `repo-${randomUUID()}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({
        workspaceId: options.workspace ?? workspaceId,
        owner: 'acme',
        name,
        fullName: `acme/${name}`,
        clonePath: cloneRoot,
      })
      .returning();

    if (options.isIndexed ?? true) {
      const rankedPaths = ['src/api.test.ts', 'src/api.ts', 'src/store.ts'];
      await pg.handle.db.insert(t.fileRank).values(
        rankedPaths.map((filePath, index) => {
          const rank = 1 - index / 10;

          return { repoId: repo!.id, filePath, pagerank: rank, hotness: 0, rank, percentile: 90 };
        }),
      );
    }

    return repo!.id;
  }

  async function extract(repoId: string) {
    return app.inject({ method: 'POST', url: `/repos/${repoId}/conventions/extract` });
  }

  async function getOverview(repoId: string): Promise<ConventionsOverview> {
    const response = await app.inject({ method: 'GET', url: `/repos/${repoId}/conventions` });
    expect(response.statusCode).toBe(200);

    return response.json();
  }

  async function update(conventionId: string, payload: Record<string, unknown>) {
    return app.inject({ method: 'PUT', url: `/conventions/${conventionId}`, payload });
  }

  function getUserPrompt(): string {
    const request = llm.calls[0]?.req as { messages: ChatMessage[] } | undefined;
    const message = request?.messages.find((item) => {
      return item.role === 'user';
    });

    return message?.content ?? '';
  }

  it('scans the ranked files with one call to the default model and stores what has evidence', async () => {
    const repoId = await insertRepo();
    expect(await getOverview(repoId)).toEqual({ candidates: [], last_scan: null });

    const response = await extract(repoId);
    expect(response.statusCode).toBe(200);

    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]?.req).toMatchObject({ model: 'gpt-5.4', maxRetries: 0 });
    expect(getUserPrompt()).toContain('File: tsconfig.json');
    expect(getUserPrompt()).toContain('File: src/api.ts');
    expect(getUserPrompt()).not.toContain('src/api.test.ts');

    const overview = await getOverview(repoId);
    expect(response.json()).toEqual(overview);
    expect(overview.last_scan?.sample_count).toBe(2);
    expect(Date.now() - Date.parse(overview.last_scan!.scanned_at)).toBeLessThan(60_000);
    expect(overview.candidates).toEqual([
      {
        ...ASYNC_RULE,
        id: expect.any(String),
        evidence_snippet: '  return await http.get("/items");',
        evidence_start_line: 2,
        evidence_end_line: 2,
        evidence_commit_sha: 'a1b2c3d4',
        status: 'pending',
      },
      {
        ...STORE_RULE,
        id: expect.any(String),
        evidence_start_line: 1,
        evidence_end_line: 1,
        evidence_commit_sha: 'a1b2c3d4',
        status: 'pending',
      },
    ]);
  });

  it('uses the model chosen in Settings', async () => {
    const repoId = await insertRepo();
    await app.inject({
      method: 'PUT',
      url: '/settings',
      payload: { feature_models: { conventions: { provider: 'openai', model: 'chosen-model' } } },
    });
    await extract(repoId);
    await app.inject({ method: 'PUT', url: '/settings', payload: { feature_models: {} } });

    expect(llm.calls[0]?.req).toMatchObject({ model: 'chosen-model' });
  });

  it('accepts, rejects, rewords and undoes, and refuses invalid input', async () => {
    const repoId = await insertRepo();
    await extract(repoId);
    const [first] = (await getOverview(repoId)).candidates;

    expect((await update(first!.id, { status: 'accepted' })).json()).toEqual({ ...first, status: 'accepted' });
    expect((await update(first!.id, { rule: '  New wording ' })).json()).toEqual({
      ...first,
      rule: 'New wording',
      status: 'accepted',
    });
    expect((await update(first!.id, { status: 'rejected' })).json().status).toBe('rejected');
    expect((await update(first!.id, { status: 'pending' })).json().status).toBe('pending');

    for (const payload of [{}, { rule: ' ' }, { rule: 'x'.repeat(301) }, { status: 'maybe' }]) {
      expect((await update(first!.id, payload)).statusCode).toBe(422);
    }
  });

  it('a re-scan replaces pending cards, keeps decided ones and doesn’t repeat them, even reworded', async () => {
    const repoId = await insertRepo();
    await extract(repoId);
    const [asyncCard, storeCard] = (await getOverview(repoId)).candidates;
    await update(asyncCard!.id, { status: 'accepted', rule: 'My wording' });

    await extract(repoId);
    const { candidates } = await getOverview(repoId);

    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({ id: asyncCard!.id, rule: 'My wording', status: 'accepted' });
    expect(candidates[1]).toMatchObject({ rule: STORE_RULE.rule, status: 'pending' });
    expect(candidates[1]!.id).not.toBe(storeCard!.id);

    await update(candidates[1]!.id, { status: 'rejected' });
    modelAnswer = { conventions: [ASYNC_RULE, STORE_RULE] };
    await extract(repoId);

    expect(
      (await getOverview(repoId)).candidates.map((candidate) => {
        return candidate.status;
      }),
    ).toEqual(['accepted', 'rejected']);
  });

  it('doesn’t repeat a card the user accepts while the model is answering', async () => {
    const repoId = await insertRepo();
    modelAnswer = { conventions: [ASYNC_RULE] };
    await extract(repoId);
    const [card] = (await getOverview(repoId)).candidates;

    const askModel = llm.completeStructured.bind(llm);
    const spy = vi.spyOn(llm, 'completeStructured').mockImplementationOnce(async (request) => {
      await update(card!.id, { status: 'accepted' });

      return askModel(request) as never;
    });
    await extract(repoId);
    spy.mockRestore();

    expect((await getOverview(repoId)).candidates).toEqual([{ ...card, status: 'accepted' }]);
  });

  it('answers 502 to an invalid model answer and keeps the old cards and scan', async () => {
    const repoId = await insertRepo();
    await extract(repoId);
    const before = await getOverview(repoId);

    modelAnswer = { conventions: [{ rule: 'No evidence fields' }] };
    const response = await extract(repoId);

    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe('external_service_error');
    expect(await getOverview(repoId)).toEqual(before);
  });

  it('answers 400 when the repo isn’t indexed, without calling the model', async () => {
    const response = await extract(await insertRepo({ isIndexed: false }));

    expect(response.statusCode).toBe(400);
    expect(llm.calls).toHaveLength(0);
  });

  it('keeps another workspace’s repos and conventions out of reach', async () => {
    const foreignRepoId = await insertRepo({ workspace: otherWorkspaceId });
    const [foreign] = await pg.handle.db
      .insert(t.conventions)
      .values({
        workspaceId: otherWorkspaceId,
        repoId: foreignRepoId,
        rule: 'Foreign',
        category: 'general',
        evidencePath: 'src/api.ts',
        evidenceSnippet: 'x',
        evidenceStartLine: 1,
        evidenceEndLine: 1,
        confidence: 0.5,
      })
      .returning();

    expect((await app.inject({ method: 'GET', url: `/repos/${foreignRepoId}/conventions` })).statusCode).toBe(404);
    expect((await extract(foreignRepoId)).statusCode).toBe(404);
    expect((await update(foreign!.id, { status: 'accepted' })).statusCode).toBe(404);
    expect(llm.calls).toHaveLength(0);

    const [unchanged] = await pg.handle.db.select().from(t.conventions).where(eq(t.conventions.id, foreign!.id));
    expect(unchanged?.status).toBe('pending');
  });

  it('the database refuses an unknown status, a confidence outside 0–1 and impossible line numbers', async () => {
    const repoId = await insertRepo({ isIndexed: false });
    const valid = {
      workspaceId,
      repoId,
      rule: 'Valid',
      category: 'general',
      evidencePath: 'src/api.ts',
      evidenceSnippet: 'return await http.get("/items");',
      evidenceStartLine: 2,
      evidenceEndLine: 2,
      confidence: 0.5,
    };

    await expect(pg.handle.db.insert(t.conventions).values(valid)).resolves.toBeDefined();
    for (const invalid of [
      { status: 'maybe' as never },
      { confidence: 1.5 },
      { evidenceStartLine: 0, evidenceEndLine: 0 },
      { evidenceStartLine: 5, evidenceEndLine: 4 },
    ]) {
      await expect(pg.handle.db.insert(t.conventions).values({ ...valid, ...invalid })).rejects.toThrow();
    }
  });

  it('an extracted skill, once switched on and linked, reaches the agent’s review prompt', async () => {
    const skill = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: {
        name: 'repo-conventions',
        description: '1 house convention extracted from acme/items',
        type: 'convention',
        source: 'extracted',
        body: '# repo-conventions\n\nUse async/await for requests',
        evidence_files: ['src/api.ts'],
        enabled: true,
      },
    });
    expect(skill.statusCode).toBe(201);
    expect(skill.json()).toMatchObject({ type: 'convention', source: 'extracted' });

    const agent = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name: 'House rules', provider: 'openai', model: 'gpt-4.1', system_prompt: 'Review.' },
    });
    const agentId = agent.json().id as string;
    const link = await app.inject({
      method: 'PUT',
      url: `/agents/${agentId}/skills`,
      payload: { skills: [{ skill_id: skill.json().id, enabled: true }] },
    });
    expect(link.statusCode).toBe(200);

    const repoId = await insertRepo({ isIndexed: false });
    const [pullRequest] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 7,
        title: 'Add retries',
        author: 'dev',
        branch: 'feat/retries',
        base: 'main',
        headSha: 'abc123',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
      })
      .returning();
    const run = await app.inject({
      method: 'POST',
      url: `/pulls/${pullRequest!.id}/review`,
      payload: { agentId },
    });
    expect(run.statusCode).toBe(200);
    await waitForPrRuns(pg.handle.db, pullRequest!.id, { expected: 1 });

    expect(getUserPrompt()).toContain('## Skills / rules\n### repo-conventions\n');
    expect(getUserPrompt()).toContain('Use async/await for requests');
  });
});
