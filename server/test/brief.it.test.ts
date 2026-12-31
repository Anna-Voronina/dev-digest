/**
 * Brief endpoints and repository against real Postgres: saving and replacing the brief,
 * when it is outdated, workspace scoping and which documents reach the model.
 */
import { describe, it, expect, beforeAll, afterAll, onTestFinished, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { PrBriefState, PrDetail, StructuredRequest } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { BRIEF_SCHEMA_NAME } from '../src/modules/brief/constants.js';

const hasDocker = await dockerAvailable();
const describeIfDocker = hasDocker ? describe : describe.skip;

const ANSWER = {
  summary: 'Limits the public API.',
  risks: [{ kind: 'security', title: 'Bypass', explanation: 'Check it.', severity: 'high', file_refs: ['a.ts'] }],
  review_focus: [{ file: 'a.ts', line: 1, reason: 'Check the limit.' }],
};

describeIfDocker('PR brief (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let cloneFolder: string;
  let repoSequence = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [workspace] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = workspace!.id;
    cloneFolder = await mkdtemp(join(tmpdir(), 'devdigest-brief-'));
  });

  afterAll(async () => {
    await pg?.stop();

    if (cloneFolder) {
      await rm(cloneFolder, { recursive: true, force: true });
    }
  });

  async function insertPr(ownerWorkspaceId: string = workspaceId) {
    const name = `brief-${repoSequence++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ownerWorkspaceId, owner: 'acme', name, fullName: `acme/${name}`, clonePath: cloneFolder })
      .returning();
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: ownerWorkspaceId,
        repoId: repo!.id,
        number: 7,
        title: 'Saved title',
        author: 'dev',
        branch: 'feat/x',
        base: 'main',
        headSha: 'sha-1',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
        body: 'Saved body',
      })
      .returning();
    await pg.handle.db
      .insert(t.prFiles)
      .values({ prId: pr!.id, path: 'a.ts', additions: 1, deletions: 0, patch: '@@ -0,0 +1 @@\n+a' });

    return pr!;
  }

  const DETAIL: PrDetail = {
    number: 7,
    title: 'Refreshed title',
    author: 'dev',
    branch: 'feat/x',
    base: 'main',
    head_sha: 'sha-2',
    additions: 1,
    deletions: 0,
    files_count: 1,
    status: 'open',
    body: 'Refreshed body',
    files: [{ path: 'a.ts', additions: 1, deletions: 0, patch: '@@ -0,0 +1 @@\n+a' }],
    commits: [{ sha: 'sha-2', message: 'new', author: 'dev', committed_at: '2026-02-01T00:00:00Z' }],
    linked_issue: null,
  };

  async function setupApp() {
    const github = new MockGitHubClient({ detail: DETAIL });
    const getPullRequest = vi.spyOn(github, 'getPullRequest');
    const llm = new MockLLMProvider('openai', { structuredBySchema: { [BRIEF_SCHEMA_NAME]: ANSWER } });
    const app = await buildTestApp({ db: pg.handle.db, overrides: { github, llm: { openrouter: llm } } });
    onTestFinished(async () => {
      await app.close();
    });
    const send = (method: 'GET' | 'POST', prId: string) => {
      return app.inject({ method, url: `/pulls/${prId}/brief` });
    };
    const readPrompt = () => {
      return (llm.calls.at(-1)!.req as StructuredRequest<unknown>).messages
        .map((message) => message.content)
        .join('\n');
    };

    return { app, send, llm, getPullRequest, readPrompt };
  }

  function listBriefRows(prId: string) {
    return pg.handle.db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId));
  }

  it('saves the brief, returns it without GitHub or a model, replaces it and deletes it with the PR (AC-22, AC-41, AC-42)', async () => {
    const { send, llm, getPullRequest } = await setupApp();
    const pr = await insertPr();

    const empty = await send('GET', pr.id);
    const posted = await send('POST', pr.id);
    const read = await send('GET', pr.id);

    expect(empty.json()).toEqual({ brief: null, is_outdated: false, is_generating: false });
    expect(posted.statusCode).toBe(200);
    expect(posted.json()).toMatchObject({
      is_outdated: false,
      is_generating: false,
      brief: { ...ANSWER, head_sha: 'sha-2', provider: 'openrouter', model: 'deepseek/deepseek-v4-flash' },
    });
    expect(read.json()).toEqual(posted.json());
    expect(llm.calls).toHaveLength(1);
    expect(getPullRequest).toHaveBeenCalledTimes(1);

    const again = await send('POST', pr.id);
    const rows = await listBriefRows(pr.id);

    expect(rows).toHaveLength(1);
    expect((rows[0]!.json as { generated_at: string }).generated_at).toBe(again.json<PrBriefState>().brief!.generated_at);

    await pg.handle.db.delete(t.pullRequests).where(eq(t.pullRequests.id, pr.id));

    expect(await listBriefRows(pr.id)).toEqual([]);
    expect((await send('GET', pr.id)).statusCode).toBe(404);
  });

  it.each([
    { name: 'title', change: { title: 'Another title' } },
    { name: 'description', change: { body: 'Another body' } },
    { name: 'newest commit', change: { headSha: 'sha-9' } },
  ])('counts the brief as outdated after a new $name (AC-43)', async ({ change }) => {
    const { send } = await setupApp();
    const pr = await insertPr();
    await send('POST', pr.id);
    const before = (await send('GET', pr.id)).json<PrBriefState>();

    await pg.handle.db.update(t.pullRequests).set(change).where(eq(t.pullRequests.id, pr.id));
    const after = (await send('GET', pr.id)).json<PrBriefState>();

    expect(before.is_outdated).toBe(false);
    expect(after).toEqual({ ...before, is_outdated: true });
  });

  it('does not count the brief as outdated after a new intent, review or document (AC-44)', async () => {
    const { send } = await setupApp();
    const pr = await insertPr();
    const posted = (await send('POST', pr.id)).json<PrBriefState>();

    await pg.handle.db.insert(t.prIntent).values({
      prId: pr.id,
      summary: 'New intent',
      inScope: [],
      outOfScope: [],
      confidence: 'high',
      sources: [],
      inputHash: 'x',
      provider: 'openrouter',
      model: 'm',
      generatedAt: new Date(),
    });
    await pg.handle.db.insert(t.reviews).values({ workspaceId, prId: pr.id, kind: 'review', verdict: 'approve', score: 90 });
    const [agent] = await pg.handle.db.select().from(t.agents).where(eq(t.agents.workspaceId, workspaceId));
    await pg.handle.db
      .insert(t.agentDocuments)
      .values({ agentId: agent!.id, repoId: pr.repoId, path: 'docs/new.md', order: 0 });
    const read = await send('GET', pr.id);

    expect(read.json()).toEqual(posted);
  });

  it('answers 404 on both routes for a PR of another workspace or an unknown one (AC-48)', async () => {
    const { send, llm } = await setupApp();
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: `other-${repoSequence++}` }).returning();
    const foreign = await insertPr(other!.id);

    const responses = [
      await send('GET', foreign.id),
      await send('POST', foreign.id),
      await send('GET', randomUUID()),
      await send('POST', randomUUID()),
    ];

    expect(responses.map((response) => response.statusCode)).toEqual([404, 404, 404, 404]);
    expect(llm.calls).toEqual([]);
    expect(await listBriefRows(foreign.id)).toEqual([]);
  });

  it('sends the documents of switched-on agents and skills only, each once (AC-32)', async () => {
    const { send, readPrompt } = await setupApp();
    const pr = await insertPr();
    const names = ['on', 'shared', 'skill-on', 'skill-off', 'agent-off', 'link-off'];

    for (const name of names) {
      const file = join(cloneFolder, `docs/${name}.md`);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, `TEXT-OF-${name}`);
    }

    const insertAgent = async (name: string, enabled: boolean, paths: string[]) => {
      const [agent] = await pg.handle.db
        .insert(t.agents)
        .values({ workspaceId, name, provider: 'openai', model: 'gpt-4.1', systemPrompt: 'x', enabled })
        .returning();

      for (const [order, path] of paths.entries()) {
        await pg.handle.db.insert(t.agentDocuments).values({ agentId: agent!.id, repoId: pr.repoId, path, order });
      }

      return agent!.id;
    };
    const attachSkill = async (agentId: string, name: string, path: string, isLinkEnabled: boolean, isEnabled: boolean) => {
      const [skill] = await pg.handle.db
        .insert(t.skills)
        .values({
          workspaceId,
          name,
          description: 'd',
          type: 'rubric',
          source: 'manual',
          body: 'b',
          enabled: isEnabled,
          injectionStatus: 'clean',
        })
        .returning();
      await pg.handle.db.insert(t.skillDocuments).values({ skillId: skill!.id, repoId: pr.repoId, path, order: 0 });
      await pg.handle.db.insert(t.agentSkills).values({ agentId, skillId: skill!.id, order: 0, enabled: isLinkEnabled });
    };
    const first = await insertAgent('brief-first', true, ['docs/on.md', 'docs/shared.md']);
    await insertAgent('brief-second', true, ['docs/shared.md']);
    await insertAgent('brief-off', false, ['docs/agent-off.md']);
    await attachSkill(first, 'brief-skill-on', 'docs/skill-on.md', true, true);
    await attachSkill(first, 'brief-skill-off', 'docs/skill-off.md', true, false);
    await attachSkill(first, 'brief-link-off', 'docs/link-off.md', false, true);

    const posted = await send('POST', pr.id);

    expect(posted.statusCode).toBe(200);
    const prompt = readPrompt();
    expect(prompt).toContain('TEXT-OF-on');
    expect(prompt).toContain('TEXT-OF-skill-on');
    expect(prompt.match(/TEXT-OF-shared/g)).toHaveLength(1);
    expect(prompt).not.toContain('TEXT-OF-agent-off');
    expect(prompt).not.toContain('TEXT-OF-skill-off');
    expect(prompt).not.toContain('TEXT-OF-link-off');
  });

  it('reads a saved value of another shape as no brief, and replaces it', async () => {
    const { send } = await setupApp();
    const pr = await insertPr();
    await pg.handle.db.insert(t.prBrief).values({ prId: pr.id, json: { summary: 'an old form' } });

    const read = await send('GET', pr.id);
    const posted = await send('POST', pr.id);

    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ brief: null, is_outdated: false, is_generating: false });
    expect(posted.json<PrBriefState>().brief!.summary).toBe(ANSWER.summary);
  });
});
