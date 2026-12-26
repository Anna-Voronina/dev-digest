/**
 * Intent endpoints and repository against real Postgres: workspace scoping,
 * errors, the upsert and the refresh transaction.
 */
import { describe, it, expect, beforeAll, afterAll, onTestFinished, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import type { PrDetail } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp, DEFAULT_PR_INTENT } from './helpers/app.js';
import { seed } from '../src/db/seed.js';
import type { Db } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import type { ContainerOverrides } from '../src/platform/container.js';
import { IntentRepository } from '../src/modules/intent/repository.js';
import { PullRepository } from '../src/modules/pulls/repository.js';

const hasDocker = await dockerAvailable();
const describeIfDocker = hasDocker ? describe : describe.skip;

describeIfDocker('PR intent (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let repoSequence = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [workspace] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = workspace!.id;
  });

  afterAll(async () => {
    await pg?.stop();
  });

  async function insertPr(ownerWorkspaceId: string = workspaceId) {
    const name = `intent-${repoSequence++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ownerWorkspaceId, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId: ownerWorkspaceId,
        repoId: repo!.id,
        number: 7,
        title: 'Old title',
        author: 'dev',
        branch: 'feat/x',
        base: 'main',
        headSha: 'oldsha',
        additions: 1,
        deletions: 0,
        filesCount: 1,
        status: 'needs_review',
        body: 'Old body',
        lastReviewedSha: 'reviewedsha',
        updatedAt: new Date('2026-01-02T03:04:05.000Z'),
      })
      .returning();
    await pg.handle.db
      .insert(t.prFiles)
      .values({ prId: pr!.id, path: 'old.ts', additions: 1, deletions: 0, patch: null });
    await pg.handle.db
      .insert(t.prCommits)
      .values({ prId: pr!.id, sha: 'oldsha', message: 'old', author: 'dev' });

    return pr!;
  }

  function createDetail(overrides: Partial<PrDetail> = {}): PrDetail {
    return {
      number: 7,
      title: 'New title',
      author: 'dev',
      branch: 'feat/y',
      base: 'develop',
      head_sha: 'newsha',
      additions: 5,
      deletions: 2,
      files_count: 2,
      status: 'open',
      body: 'New body',
      files: [
        { path: 'a.ts', additions: 1, deletions: 0, patch: '@@ -1 +1 @@\n+a' },
        { path: 'b.ts', additions: 4, deletions: 2, patch: null },
      ],
      commits: [{ sha: 'newsha', message: 'new', author: 'dev', committed_at: '2026-02-01T00:00:00Z' }],
      linked_issue: null,
      ...overrides,
    };
  }

  async function setupApp(overrides: ContainerOverrides = {}) {
    const app = await buildTestApp({
      db: pg.handle.db,
      overrides: { github: new MockGitHubClient({ detail: createDetail() }), ...overrides },
    });
    onTestFinished(async () => {
      await app.close();
    });
    const request = (method: 'GET' | 'POST', prId: string) => {
      return app.inject({ method, url: `/pulls/${prId}/intent` });
    };

    return { app, request };
  }

  function listFiles(prId: string) {
    return pg.handle.db
      .select({ path: t.prFiles.path })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId))
      .orderBy(asc(t.prFiles.path));
  }

  function listIntentRows(prId: string) {
    return pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
  }

  it('answers an empty state, then saves and returns the intent, and marks it outdated after a change', async () => {
    const github = new MockGitHubClient({ detail: createDetail() });
    const getPullRequest = vi.spyOn(github, 'getPullRequest');
    const { request } = await setupApp({ github });
    const pr = await insertPr();

    const empty = await request('GET', pr.id);
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ intent: null, is_outdated: false, is_generating: false });
    expect(getPullRequest).not.toHaveBeenCalled();

    const posted = await request('POST', pr.id);
    expect(posted.statusCode).toBe(200);
    expect(posted.json()).toMatchObject({
      is_outdated: false,
      is_generating: false,
      intent: {
        pr_id: pr.id,
        summary: DEFAULT_PR_INTENT.summary,
        in_scope: DEFAULT_PR_INTENT.in_scope,
        out_of_scope: DEFAULT_PR_INTENT.out_of_scope,
        confidence: 'medium',
        provider: 'openrouter',
        model: 'deepseek/deepseek-v4-flash',
      },
    });
    expect((await request('GET', pr.id)).json()).toEqual(posted.json());

    await pg.handle.db.update(t.pullRequests).set({ headSha: 'another' }).where(eq(t.pullRequests.id, pr.id));
    expect((await request('GET', pr.id)).json()).toMatchObject({
      is_outdated: true,
      intent: { summary: DEFAULT_PR_INTENT.summary },
    });
  });

  it('keeps one row per PR and replaces it on the next generation', async () => {
    const openrouter = new MockLLMProvider('openai', { structuredBySchema: { PrIntent: DEFAULT_PR_INTENT } });
    const { request } = await setupApp({ llm: { openrouter } });
    const pr = await insertPr();
    await request('POST', pr.id);

    vi.spyOn(openrouter, 'completeStructured').mockResolvedValue({
      data: { summary: 'Second answer', in_scope: [], out_of_scope: ['x'], confidence: 'high' },
      model: 'm',
      tokensIn: 1,
      tokensOut: 1,
      costUsd: null,
      raw: '',
      attempts: 1,
    });
    const second = await request('POST', pr.id);

    const rows = await listIntentRows(pr.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ summary: 'Second answer', inScope: [], outOfScope: ['x'], confidence: 'low' });
    expect(second.json().intent.summary).toBe('Second answer');
  });

  it('refreshes the PR without touching its status, update time or reviewed commit', async () => {
    const { request } = await setupApp();
    const pr = await insertPr();

    expect((await request('POST', pr.id)).statusCode).toBe(200);

    const [row] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.id, pr.id));
    expect(row).toMatchObject({
      title: 'New title',
      body: 'New body',
      branch: 'feat/y',
      base: 'develop',
      headSha: 'newsha',
      additions: 5,
      deletions: 2,
      filesCount: 2,
      status: 'needs_review',
      lastReviewedSha: 'reviewedsha',
      updatedAt: new Date('2026-01-02T03:04:05.000Z'),
    });
    expect(await listFiles(pr.id)).toEqual([{ path: 'a.ts' }, { path: 'b.ts' }]);
    const commits = await pg.handle.db.select().from(t.prCommits).where(eq(t.prCommits.prId, pr.id));
    expect(commits.map((commit) => commit.sha)).toEqual(['newsha']);
  });

  it('leaves no duplicate files after parallel refreshes', async () => {
    const repository = new PullRepository(pg.handle.db);
    const pr = await insertPr();

    await Promise.all(
      Array.from({ length: 5 }, () => {
        return repository.saveRefresh(workspaceId, pr.id, createDetail());
      }),
    );

    expect(await listFiles(pr.id)).toEqual([{ path: 'a.ts' }, { path: 'b.ts' }]);
  });

  it('saves nothing of a refresh when a later insert fails', async () => {
    const repository = new PullRepository(pg.handle.db);
    const pr = await insertPr();
    const broken = createDetail({
      commits: [{ sha: 'newsha', message: 'new', author: 'dev', committed_at: 'not a date' }],
    });

    await expect(repository.saveRefresh(workspaceId, pr.id, broken)).rejects.toThrow();

    const [row] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.id, pr.id));
    expect(row!.title).toBe('Old title');
    expect(await listFiles(pr.id)).toEqual([{ path: 'old.ts' }]);
  });

  it('leaves no duplicates when the PR page loads while a refresh is being saved', async () => {
    const { app } = await setupApp();
    const pr = await insertPr();
    let pageLoad: Promise<{ statusCode: number }> | undefined;

    // The refresh commits only after the page's own save has started waiting for it.
    await pg.handle.db.transaction(async (transaction) => {
      await new PullRepository(transaction as unknown as Db).saveRefresh(workspaceId, pr.id, createDetail());
      pageLoad = app.inject({ method: 'GET', url: `/pulls/${pr.id}` }).then((response) => {
        return { statusCode: response.statusCode };
      });
      await vi.waitFor(async () => {
        const waiting = await pg.handle.db.execute(
          sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()`,
        );
        expect(waiting).toHaveLength(1);
      }, 5_000);
    });

    expect(await pageLoad).toEqual({ statusCode: 200 });
    expect(await listFiles(pr.id)).toEqual([{ path: 'a.ts' }, { path: 'b.ts' }]);
    const commits = await pg.handle.db.select().from(t.prCommits).where(eq(t.prCommits.prId, pr.id));
    expect(commits).toHaveLength(1);
  });

  it('saves the title and newest commit when the PR page loads', async () => {
    const { app } = await setupApp();
    const pr = await insertPr();

    const response = await app.inject({ method: 'GET', url: `/pulls/${pr.id}` });

    expect(response.json()).toMatchObject({ id: pr.id, title: 'New title', head_sha: 'newsha' });
    const [row] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.id, pr.id));
    expect(row).toMatchObject({ title: 'New title', body: 'New body', headSha: 'newsha' });
  });

  it('scopes every repository call by workspace', async () => {
    const repository = new IntentRepository(pg.handle.db);
    const { request } = await setupApp();
    const pr = await insertPr();
    await request('POST', pr.id);
    const saved = (await repository.findIntent(workspaceId, pr.id))!;
    const otherId = randomUUID();

    expect(await repository.findPr(otherId, pr.id)).toBeUndefined();
    expect(await repository.findIntent(otherId, pr.id)).toBeUndefined();
    await repository.saveIntent(otherId, { ...saved, summary: 'Overwritten' });
    await new PullRepository(pg.handle.db).saveRefresh(otherId, pr.id, createDetail({ title: 'Overwritten', files: [] }));

    expect((await repository.findIntent(workspaceId, pr.id))!.summary).toBe(DEFAULT_PR_INTENT.summary);
    expect((await repository.findPr(workspaceId, pr.id))!.title).toBe('New title');
    expect(await listFiles(pr.id)).toHaveLength(2);
  });

  it.each(['GET', 'POST'] as const)(
    '%s answers 404 for an unknown PR and one of another workspace, and 422 for a bad id',
    async (method) => {
      const github = new MockGitHubClient({ detail: createDetail() });
      const getPullRequest = vi.spyOn(github, 'getPullRequest');
      const { request } = await setupApp({ github });
      const [other] = await pg.handle.db
        .insert(t.workspaces)
        .values({ name: `other-${method}` })
        .returning();
      const foreignPr = await insertPr(other!.id);

      for (const prId of [randomUUID(), foreignPr.id]) {
        const response = await request(method, prId);
        expect(response.statusCode).toBe(404);
        expect(response.json().error.code).toBe('not_found');
      }

      expect((await request(method, 'not-a-uuid')).statusCode).toBe(422);
      expect(getPullRequest).not.toHaveBeenCalled();
      expect(await listIntentRows(foreignPr.id)).toEqual([]);
    },
  );

  it('answers 502 without the provider text when the model fails, and keeps the old intent', async () => {
    const openrouter = new MockLLMProvider('openai', { structuredBySchema: { PrIntent: DEFAULT_PR_INTENT } });
    const { request } = await setupApp({ llm: { openrouter } });
    const pr = await insertPr();
    const first = await request('POST', pr.id);
    vi.spyOn(openrouter, 'completeStructured').mockRejectedValue(new Error('PROVIDER-TEXT sk-SECRET'));

    const failed = await request('POST', pr.id);

    expect(failed.statusCode).toBe(502);
    expect(failed.body).not.toMatch(/PROVIDER-TEXT|SECRET/);
    expect((await request('GET', pr.id)).json()).toEqual(first.json());
  });

  it('answers 500 config_error when the key of the intent model is missing', async () => {
    // No openrouter mock and an empty key store: the container refuses before any request.
    const { request } = await setupApp({ llm: { openrouter: undefined } });
    const pr = await insertPr();

    const response = await request('POST', pr.id);

    expect(response.statusCode).toBe(500);
    expect(response.json().error.code).toBe('config_error');
  });
});
