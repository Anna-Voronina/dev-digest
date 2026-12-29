/**
 * `GET /pulls/:id/blast` and `/history` against a real Postgres: a small saved
 * index gives callers, endpoints of one and two steps and the right order.
 */
import { describe, it, expect, beforeAll, afterAll, onTestFinished, vi } from 'vitest';
import type { BlastRadiusResponse, PrHistoryResponse } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp, type TestAppOptions } from './helpers/app.js';
import { seed } from '../src/db/seed.js';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';
import { INDEXER_VERSION } from '../src/modules/repo-intel/constants.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

/** `[path, rank]` of every indexed file. */
const RANKS: [string, number][] = [
  ['src/math.ts', 1],
  ['src/text.ts', 1],
  ['src/index.ts', 1],
  ['src/sum-service.ts', 9],
  ['src/title-service.ts', 3],
  ['src/routes.ts', 1],
  ['src/through-index.ts', 1],
  ['test/sum.test.ts', 100],
];

d('blast routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let prId: string;
  let foreignPrId: string;

  async function createPr(workspaceId: string, name: string) {
    const db = pg.handle.db;
    const [repo] = await db
      .insert(t.repos)
      .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
      .returning();
    const [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId: repo!.id,
        number: 7,
        title: 'Change the sum',
        author: 'ann',
        branch: 'feat/sum',
        base: 'main',
        headSha: 'deadbeef',
        filesCount: 3,
      })
      .returning();
    await db.insert(t.prFiles).values([
      { prId: pr!.id, path: 'src/math.ts', additions: 5, deletions: 1 },
      { prId: pr!.id, path: 'src/text.ts', additions: 1, deletions: 0 },
      { prId: pr!.id, path: 'src/added.ts', additions: 2, deletions: 0 },
    ]);

    return { repoId: repo!.id, prId: pr!.id };
  }

  async function saveIndex(repoId: string) {
    const repository = new RepoIntelRepository(pg.handle.db);
    const symbol = (path: string, name: string) => {
      return { repoId, path, name, kind: 'function', line: 1, endLine: 9, exported: true, signature: null, contentHash: 'h' };
    };
    const call = (fromPath: string, toSymbol: string, line: number) => {
      return { repoId, fromPath, toSymbol, line, contentHash: 'h' };
    };

    await repository.insertSymbols([
      symbol('src/math.ts', 'sum'),
      symbol('src/math.ts', 'unused'),
      symbol('src/text.ts', 'title'),
      symbol('src/sum-service.ts', 'addAll'),
      symbol('src/title-service.ts', 'makeTitle'),
    ]);
    await repository.insertReferences([
      call('src/sum-service.ts', 'sum', 3),
      call('src/title-service.ts', 'title', 4),
      call('test/sum.test.ts', 'sum', 5),
    ]);
    await repository.replaceEdges(
      repoId,
      (
        [
          ['src/sum-service.ts', 'src/math.ts'],
          ['src/title-service.ts', 'src/index.ts'],
          ['src/index.ts', 'src/text.ts'],
          ['test/sum.test.ts', 'src/math.ts'],
          ['src/routes.ts', 'src/sum-service.ts'],
          // An importer of the caller only through an index file.
          ['src/index.ts', 'src/title-service.ts'],
          ['src/through-index.ts', 'src/index.ts'],
        ] as const
      ).map(([fromFile, toFile]) => ({ fromFile, toFile })),
    );
    await repository.resolveReferences(repoId, { reset: false });
    await repository.replaceFileRank(
      repoId,
      RANKS.map(([filePath, rank]) => ({ filePath, pagerank: rank, hotness: 0, rank, percentile: 50 })),
    );
    await repository.replaceFileFacts(repoId, [
      { filePath: 'src/sum-service.ts', endpoints: [], crons: ['0 3 * * *'] },
      { filePath: 'src/routes.ts', endpoints: ['GET /sums'], crons: [] },
      { filePath: 'src/through-index.ts', endpoints: ['GET /not-through-index'], crons: [] },
    ]);
    await repository.upsertIndexState({
      repoId,
      lastIndexedSha: 'abc123',
      indexerVersion: INDEXER_VERSION,
      status: 'full',
      filesIndexed: RANKS.length,
      filesSkipped: 0,
      stats: {},
    });
  }

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [workspace] = await pg.handle.db.select().from(t.workspaces);
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();

    const own = await createPr(workspace!.id, 'sums');
    await saveIndex(own.repoId);
    prId = own.prId;
    foreignPrId = (await createPr(other!.id, 'foreign')).prId;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function createApp(options: TestAppOptions = {}) {
    const app = await buildTestApp({ db: pg.handle.db, env: { REPO_INTEL_ENABLED: 'true' }, ...options });
    onTestFinished(async () => {
      await app.close();
    });

    return app;
  }

  it('GET /pulls/:id/blast answers from the saved index', async () => {
    const app = await createApp();

    const response = await app.inject({ method: 'GET', url: `/pulls/${prId}/blast` });

    expect(response.statusCode).toBe(200);
    const map = response.json() as BlastRadiusResponse;
    expect(map.downstream).toEqual([
      {
        symbol: 'sum',
        file: 'src/math.ts',
        caller_count: 2,
        callers: [
          {
            name: 'addAll',
            file: 'src/sum-service.ts',
            line: 3,
            is_test: false,
            endpoints: ['GET /sums'],
            crons: ['0 3 * * *'],
          },
          { name: 'sum.test.ts', file: 'test/sum.test.ts', line: 5, is_test: true, endpoints: [], crons: [] },
        ],
        endpoints_affected: ['GET /sums'],
        crons_affected: ['0 3 * * *'],
      },
      {
        symbol: 'title',
        file: 'src/text.ts',
        caller_count: 1,
        callers: [
          { name: 'makeTitle', file: 'src/title-service.ts', line: 4, is_test: false, endpoints: [], crons: [] },
        ],
        endpoints_affected: [],
        crons_affected: [],
      },
    ]);
    expect(map.changed_symbols.map((symbol) => symbol.name).sort()).toEqual(['sum', 'title', 'unused']);
    expect(map.totals).toEqual({ symbols: 3, callers: 3, endpoints: 1, crons: 1 });
    expect(map).toMatchObject({ degraded: false, reason: null, indexed_sha: 'abc123' });
    expect(map.coverage).toEqual({ files_total: 3, files_saved: 3, files_not_indexed: 1 });
  });

  it.each(['blast', 'history'])('GET /pulls/:id/%s hides a PR of another workspace', async (route) => {
    const app = await createApp({ overrides: { github: new MockGitHubClient() } });

    for (const id of [foreignPrId, UNKNOWN_ID]) {
      const response = await app.inject({ method: 'GET', url: `/pulls/${id}/${route}` });
      expect(response.statusCode).toBe(404);
    }

    const malformed = await app.inject({ method: 'GET', url: `/pulls/not-a-uuid/${route}` });
    expect(malformed.statusCode).toBe(422);
  });

  it('GET /pulls/:id/history lists the prior PRs', async () => {
    const github = new MockGitHubClient({
      pullsTouchingFiles: {
        currentMergedAt: null,
        pulls: [{ number: 3, title: 'Add sum', author: 'bo', merged_at: '2026-01-02T00:00:00Z', paths: ['src/math.ts'] }],
      },
    });
    const app = await createApp({ overrides: { github } });

    const response = await app.inject({ method: 'GET', url: `/pulls/${prId}/history` });

    expect(response.statusCode).toBe(200);
    expect(response.json() as PrHistoryResponse).toEqual({
      history: [
        {
          pr_number: 3,
          title: 'Add sum',
          author: 'bo',
          merged_at: '2026-01-02T00:00:00Z',
          files_overlap: ['src/math.ts'],
          notes: '',
        },
      ],
      files_checked: 3,
      files_total: 3,
    });
    expect(github.historyRequests).toEqual([{ n: 7, paths: ['src/math.ts', 'src/added.ts', 'src/text.ts'] }]);
  });

  it('GET /pulls/:id/history answers 400 without a GitHub token', async () => {
    const app = await createApp();

    const response = await app.inject({ method: 'GET', url: `/pulls/${prId}/history` });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('github_unavailable');
  });

  it('GET /pulls/:id/history answers 502 with our own text, and the request log says why', async () => {
    const lines: string[] = [];
    // The logger writes to stdout as it is when the app is built.
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk));

      return true;
    });
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect to GITHUB-HOST failed'), { code: 'ECONNREFUSED' }),
      });
    });
    onTestFinished(() => {
      stdout.mockRestore();
      vi.unstubAllGlobals();
    });
    const app = await createApp({
      env: { LOG_LEVEL: 'error' },
      overrides: { github: new OctokitGitHubClient('made-up-token') },
    });

    const response = await app.inject({ method: 'GET', url: `/pulls/${prId}/history` });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({
      error: { code: 'external_service_error', message: "GitHub didn't answer the request" },
    });
    const logged = lines.filter((line) => line.includes('blast radius: prior PRs failed'));
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0]!)).toMatchObject({
      reqId: expect.any(String),
      prId,
      cause: { code: 'ECONNREFUSED' },
    });
    expect(lines.join('')).not.toContain('made-up-token');
  });

  it('GET /pulls/:id/history takes at most 30 requests a minute', async () => {
    // The rate limit is off under `NODE_ENV=test`.
    const app = await createApp({
      env: { NODE_ENV: 'production', LOG_LEVEL: 'silent' },
      overrides: { github: new MockGitHubClient() },
    });
    const statuses: number[] = [];

    for (let request = 0; request < 31; request += 1) {
      const response = await app.inject({ method: 'GET', url: `/pulls/${prId}/history` });
      statuses.push(response.statusCode);
    }

    expect(statuses.slice(0, 30).every((status) => status === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});
