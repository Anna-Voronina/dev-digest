/**
 * `POST /repos/:id/resync` and `GET /repos/:id/index-state` against a real
 * Postgres: who may call them, what a client reads about its re-sync, what the
 * database keeps, and what a map shows while the index is replaced. Git is a mock.
 */
import { describe, it, expect, beforeAll, afterAll, onTestFinished, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RepoIndexState, ResyncAccepted, type BlastRadiusResponse } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { seed } from '../src/db/seed.js';
import { MockGitClient, type MockGitOptions } from '../src/adapters/mocks.js';
import type { ContainerOverrides } from '../src/platform/container.js';
import * as t from '../src/db/schema.js';
import { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';
import { DEFAULT_REPO_MAP_TOKEN_BUDGET, INDEXER_VERSION } from '../src/modules/repo-intel/constants.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
const SECRET_ERROR = 'fatal: unable to access /srv/secret-path/clones';

function createGate() {
  let open: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { promise, open };
}

/** An import graph that waits, which holds a build after its first delete. */
function createHeldGraph() {
  const gate = createGate();
  let isReached = false;
  const depgraph = {
    buildEdges: async () => {
      isReached = true;
      await gate.promise;

      return [];
    },
  };

  return {
    depgraph,
    release: gate.open,
    waitUntilHeld: () => {
      return vi.waitFor(() => {
        expect(isReached).toBe(true);
      }, { timeout: 10_000 });
    },
  };
}

d('re-sync routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let otherWorkspaceId: string;
  let clonePath: string;
  let repoNumber = 0;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [workspace] = await pg.handle.db.select().from(t.workspaces);
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    workspaceId = workspace!.id;
    otherWorkspaceId = other!.id;
    clonePath = await mkdtemp(join(tmpdir(), 'resync-it-'));
    await writeFile(join(clonePath, 'a.ts'), 'export function go() {}\n');
  });
  afterAll(async () => {
    await pg?.stop();
    if (clonePath) {
      await rm(clonePath, { recursive: true, force: true });
    }
  });

  async function createRepo(inWorkspace = workspaceId) {
    repoNumber += 1;
    const name = `resync-${repoNumber}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: inWorkspace, owner: 'acme', name, fullName: `acme/${name}`, clonePath })
      .returning();

    return repo!.id;
  }

  async function createApp(git: MockGitClient, overrides: ContainerOverrides = {}) {
    const app = await buildTestApp({
      db: pg.handle.db,
      env: { REPO_INTEL_ENABLED: 'true' },
      overrides: { git, depgraph: { buildEdges: async () => {
        return [];
      } }, ...overrides },
    });
    onTestFinished(async () => {
      await app.close();
    });

    return app;
  }

  function createGit(options: MockGitOptions = {}) {
    return new MockGitClient({ head: 'sha-new', syncedHead: 'sha-new', defaultBranch: 'trunk', ...options });
  }

  type App = Awaited<ReturnType<typeof createApp>>;

  async function startResync(app: App, repoId: string): Promise<string> {
    const response = await app.inject({ method: 'POST', url: `/repos/${repoId}/resync` });
    expect(response.statusCode).toBe(202);
    const answer = ResyncAccepted.parse(response.json());
    if (!('jobId' in answer)) {
      throw new Error('The re-sync was not started');
    }

    return answer.jobId;
  }

  async function readState(app: App, repoId: string) {
    const response = await app.inject({ method: 'GET', url: `/repos/${repoId}/index-state` });
    expect(response.statusCode).toBe(200);

    return { body: response.body, state: RepoIndexState.parse(response.json()) };
  }

  async function readSavedBranch(repoId: string) {
    const [repo] = await pg.handle.db.select().from(t.repos).where(eq(t.repos.id, repoId));

    return repo!.defaultBranch;
  }

  async function countJobs() {
    return (await pg.handle.db.select().from(t.jobs)).length;
  }

  async function readSavedState(repoId: string) {
    return new RepoIntelRepository(pg.handle.db).tryGetIndexState(repoId, { shouldThrow: true });
  }

  it('answers 404 for another workspace and for an unknown repository, and starts nothing', async () => {
    const git = createGit();
    const app = await createApp(git);
    const foreignId = await createRepo(otherWorkspaceId);
    const jobsBefore = await countJobs();

    for (const id of [foreignId, UNKNOWN_ID]) {
      const post = await app.inject({ method: 'POST', url: `/repos/${id}/resync` });
      const get = await app.inject({ method: 'GET', url: `/repos/${id}/index-state` });
      expect([post.statusCode, get.statusCode]).toEqual([404, 404]);
    }

    const post = await app.inject({ method: 'POST', url: '/repos/not-a-uuid/resync' });
    const get = await app.inject({ method: 'GET', url: '/repos/not-a-uuid/index-state' });
    expect([post.statusCode, get.statusCode]).toEqual([422, 422]);

    await app.container.jobs.onIdle();
    expect(await countJobs()).toBe(jobsBefore);
    expect(git.syncs).toEqual([]);
  });

  it('gives the ID of the re-sync, shows it as running and then done, and saves the branch', async () => {
    const git = createGit();
    const held = createGate();
    const sync = git.sync.bind(git);
    git.sync = async (ref, branch) => {
      await held.promise;

      return sync(ref, branch);
    };
    onTestFinished(held.open);
    const app = await createApp(git);
    const repoId = await createRepo();

    const initial = await readState(app, repoId);
    expect(initial.state).toMatchObject({ resync: null, degradedReason: 'no_data' });

    const jobId = await startResync(app, repoId);
    expect((await readState(app, repoId)).state.resync).toEqual({ id: jobId, state: 'running', reason: null });
    // A second request joins the running one.
    await expect(startResync(app, repoId)).resolves.toBe(jobId);

    held.open();
    await app.container.jobs.onIdle();

    const { state } = await readState(app, repoId);
    expect(state.resync).toEqual({ id: jobId, state: 'done', reason: null });
    expect(state).toMatchObject({ repoId, status: 'full', lastIndexedSha: 'sha-new', filesIndexed: 1 });
    expect(new Date(state.updatedAt).toISOString()).toBe(state.updatedAt);
    expect(git.syncs.map((entry) => {
      return entry.branch;
    })).toEqual(['trunk']);
    await expect(readSavedBranch(repoId)).resolves.toBe('trunk');
  });

  it('reports a failed download with its reason only, and keeps the saved branch and index', async () => {
    const git = createGit();
    git.sync = async () => {
      throw new Error(SECRET_ERROR);
    };
    const app = await createApp(git);
    const repoId = await createRepo();

    const post = await app.inject({ method: 'POST', url: `/repos/${repoId}/resync` });
    await app.container.jobs.onIdle();
    const { body, state } = await readState(app, repoId);
    const { jobId } = post.json() as { jobId: string };

    expect(state.resync).toEqual({ id: jobId, state: 'failed', reason: 'download_failed' });
    expect(post.body + body).not.toContain('secret-path');
    await expect(readSavedBranch(repoId)).resolves.toBe('main');
    await expect(readSavedState(repoId)).resolves.toBeNull();
    const [job] = await pg.handle.db.select().from(t.jobs).where(eq(t.jobs.id, jobId));
    expect(job!.error).not.toContain('secret-path');
  });

  it('answers 202 without an ID when the re-sync cannot be started', async () => {
    const app = await createApp(createGit());
    const repoId = await createRepo();
    vi.spyOn(app.container.jobs, 'enqueue').mockRejectedValue(new Error(SECRET_ERROR));

    const response = await app.inject({ method: 'POST', url: `/repos/${repoId}/resync` });

    expect(response.statusCode).toBe(202);
    expect(ResyncAccepted.parse(response.json())).not.toHaveProperty('jobId');
    expect(response.body).not.toContain('secret-path');
    expect((await readState(app, repoId)).state.resync).toBeNull();
  });

  /** A repository with an index at `sha-old`, and a PR that changes its one file. */
  async function createIndexedRepo(status: 'full' | 'partial') {
    const repoId = await createRepo();
    const repository = new RepoIntelRepository(pg.handle.db);
    await repository.insertSymbols([
      { repoId, path: 'a.ts', name: 'go', kind: 'function', line: 1, endLine: 1, exported: true, signature: null, contentHash: 'h' },
    ]);
    await repository.upsertIndexState({
      repoId,
      lastIndexedSha: 'sha-old',
      indexerVersion: INDEXER_VERSION,
      status,
      filesIndexed: 1,
      filesSkipped: 0,
      stats: {},
    });
    const [pr] = await pg.handle.db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 1,
        title: 'Change go',
        author: 'ann',
        branch: 'feat/go',
        base: 'main',
        headSha: 'deadbeef',
        filesCount: 1,
      })
      .returning();
    await pg.handle.db.insert(t.prFiles).values({ prId: pr!.id, path: 'a.ts', additions: 1, deletions: 0 });

    return { repoId, prId: pr!.id };
  }

  async function readMap(app: App, prId: string) {
    const response = await app.inject({ method: 'GET', url: `/pulls/${prId}/blast` });
    expect(response.statusCode).toBe(200);

    return response.json() as BlastRadiusResponse;
  }

  /** A `partial` index is rebuilt in full, a `full` one only in the changed files. */
  const BUILDS = [
    ['a full', 'partial'],
    ['an incremental', 'full'],
  ] as const;

  it.each(BUILDS)('shows the map from before while %s build replaces the index', async (_name, status) => {
    const held = createHeldGraph();
    onTestFinished(held.release);
    const app = await createApp(createGit({ diffNameOnly: ['a.ts'] }), { depgraph: held.depgraph });
    const { repoId, prId } = await createIndexedRepo(status);

    await startResync(app, repoId);
    await held.waitUntilHeld();

    await expect(readSavedState(repoId)).resolves.toMatchObject({ status: 'failed', lastIndexedSha: '' });
    const during = await readMap(app, prId);
    expect(during.indexed_sha).toBe('sha-old');
    expect(during.reason).not.toBe('index_failed');

    held.release();
    await app.container.jobs.onIdle();

    const after = await readMap(app, prId);
    expect(after.indexed_sha).toBe('sha-new');
    expect(after.reason).not.toBe('index_failed');
  });

  it('shows `index_failed` after a restart that interrupted a build, and then rebuilds in full', async () => {
    const held = createHeldGraph();
    const first = await createApp(createGit({ diffNameOnly: ['a.ts'] }), { depgraph: held.depgraph });
    const { repoId, prId } = await createIndexedRepo('full');
    onTestFinished(async () => {
      held.release();
      await first.container.jobs.onIdle();
    });
    await startResync(first, repoId);
    await held.waitUntilHeld();

    // A restart: freshly loaded modules have nothing in memory, the database stays.
    vi.resetModules();
    const fresh = await import('./helpers/app.js');
    const buildEdges = vi.fn(async () => {
      return [];
    });
    const git = createGit();
    const second = await fresh.buildTestApp({
      db: pg.handle.db,
      env: { REPO_INTEL_ENABLED: 'true' },
      overrides: { git, depgraph: { buildEdges } },
    });
    onTestFinished(async () => {
      await second.close();
    });

    expect(await readMap(second, prId)).toMatchObject({ reason: 'index_failed', indexed_sha: null });
    expect((await readState(second, repoId)).state.resync).toBeNull();

    // Nothing changed for git, so only a full build gives the commit back.
    await startResync(second, repoId);
    await second.container.jobs.onIdle();

    expect(buildEdges).toHaveBeenCalledTimes(1);
    expect(await readMap(second, prId)).toMatchObject({ indexed_sha: 'sha-new' });
    await expect(readSavedState(repoId)).resolves.toMatchObject({ status: 'full' });
  });

  describe('the repo map when a commit changes no code', () => {
    const repository = () => new RepoIntelRepository(pg.handle.db);

    async function createRepoAt(lastIndexedSha: string) {
      const repoId = await createRepo();
      await repository().upsertIndexState({
        repoId,
        lastIndexedSha,
        indexerVersion: INDEXER_VERSION,
        status: 'partial',
        filesIndexed: 7,
        filesSkipped: 2,
        stats: {},
      });

      return repoId;
    }

    async function putMaps(repoId: string, commitSha: string) {
      await repository().putRepoMapCache(repoId, commitSha, 500, 'small map', 11);
      await repository().putRepoMapCache(repoId, commitSha, 1500, 'large map', 33);
    }

    async function listMaps(repoId: string) {
      const rows = await pg.handle.db.select().from(t.repoMapCache).where(eq(t.repoMapCache.repoId, repoId));

      return rows
        .map((row) => {
          return `${row.commitSha} ${row.tokenBudget} ${row.mapText} ${row.tokenCount}`;
        })
        .sort();
    }

    function expectMaps(...commits: string[]) {
      return commits
        .flatMap((commit) => {
          return [`${commit} 1500 large map 33`, `${commit} 500 small map 11`];
        })
        .sort();
    }

    it('copies every map of the previous commit, and changes only the commit of the index', async () => {
      const repoId = await createRepoAt('sha-a');
      await putMaps(repoId, 'sha-a');

      await repository().advanceSha(repoId, 'sha-b');

      await expect(listMaps(repoId)).resolves.toEqual(expectMaps('sha-a', 'sha-b'));
      await expect(readSavedState(repoId)).resolves.toMatchObject({
        lastIndexedSha: 'sha-b',
        status: 'partial',
        filesIndexed: 7,
        filesSkipped: 2,
      });
    });

    it('keeps the maps of the new and the previous commit only, also on the way back', async () => {
      const repoId = await createRepoAt('sha-a');
      await putMaps(repoId, 'sha-a');
      await repository().advanceSha(repoId, 'sha-b');

      await repository().advanceSha(repoId, 'sha-c');

      await expect(listMaps(repoId)).resolves.toEqual(expectMaps('sha-b', 'sha-c'));

      await repository().advanceSha(repoId, 'sha-b');

      await expect(listMaps(repoId)).resolves.toEqual(expectMaps('sha-b', 'sha-c'));
      await expect(readSavedState(repoId)).resolves.toMatchObject({ lastIndexedSha: 'sha-b' });
    });

    it('moves the commit and adds no map when the previous commit has none', async () => {
      const repoId = await createRepoAt('sha-a');

      await repository().advanceSha(repoId, 'sha-b');

      await expect(readSavedState(repoId)).resolves.toMatchObject({ lastIndexedSha: 'sha-b' });
      await expect(listMaps(repoId)).resolves.toEqual([]);
    });

    it('changes neither the maps nor the commit when the write fails', async () => {
      const repoId = await createRepoAt('sha-a');
      await putMaps(repoId, 'sha-older');
      await putMaps(repoId, 'sha-a');
      // The database refuses the last write, after the maps were deleted and copied.
      await pg.handle.db.execute(sql`
        CREATE FUNCTION refuse_state_update() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'refused by the test'; END $$`);
      onTestFinished(async () => {
        await pg.handle.db.execute(sql`DROP FUNCTION refuse_state_update() CASCADE`);
      });
      await pg.handle.db.execute(
        sql.raw(`
          CREATE TRIGGER refuse_state_update BEFORE UPDATE ON repo_index_state
          FOR EACH ROW WHEN (NEW.repo_id = '${repoId}') EXECUTE FUNCTION refuse_state_update()`),
      );

      // Drizzle keeps the database's own error as the cause.
      await expect(repository().advanceSha(repoId, 'sha-b')).rejects.toMatchObject({
        cause: { message: 'refused by the test' },
      });

      await expect(listMaps(repoId)).resolves.toEqual(expectMaps('sha-a', 'sha-older'));
      await expect(readSavedState(repoId)).resolves.toMatchObject({ lastIndexedSha: 'sha-a' });
    });

    it('leaves the maps alone when the index has no commit', async () => {
      const repoId = await createRepoAt('');
      await putMaps(repoId, 'sha-a');
      await putMaps(repoId, 'sha-older');

      await repository().advanceSha(repoId, 'sha-b');

      await expect(listMaps(repoId)).resolves.toEqual(expectMaps('sha-a', 'sha-older'));
    });

    it('still gives reviews the same repo map after a re-sync with only document changes', async () => {
      const app = await createApp(createGit({ diffNameOnly: ['docs/rules.md'] }));
      const { repoId } = await createIndexedRepo('full');
      await repository().putRepoMapCache(repoId, 'sha-old', DEFAULT_REPO_MAP_TOKEN_BUDGET, 'the skeleton', 42);
      const before = await app.container.repoIntel.getRepoMap(repoId);
      expect(before).toMatchObject({ text: 'the skeleton', tokens: 42 });

      await startResync(app, repoId);
      await app.container.jobs.onIdle();

      // The re-sync moved the index to the new commit without building it.
      await expect(readSavedState(repoId)).resolves.toMatchObject({ status: 'full', lastIndexedSha: 'sha-new' });
      const after = await app.container.repoIntel.getRepoMap(repoId);
      expect(after).toMatchObject({ text: 'the skeleton', tokens: 42 });
      expect(after.degraded).toBeFalsy();
    });
  });
});
