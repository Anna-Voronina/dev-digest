/**
 * The `clone` job against a real Postgres: the default branch after the first
 * clone, and what the refresh button queues. Git is a mock.
 */
import { describe, it, expect, beforeAll, afterAll, onTestFinished } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { seed } from '../src/db/seed.js';
import { MockGitClient, MockGitHubClient } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { INDEX_JOB_KIND } from '../src/modules/repo-intel/constants.js';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

d('clone job (Testcontainers pg)', () => {
  let pg: PgFixture;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function createApp(git: MockGitClient) {
    const app = await buildTestApp({
      db: pg.handle.db,
      overrides: { git, github: new MockGitHubClient() },
    });
    onTestFinished(async () => {
      await app.close();
    });

    return app;
  }

  async function addRepo(app: Awaited<ReturnType<typeof createApp>>, name: string) {
    const response = await app.inject({
      method: 'POST',
      url: '/repos',
      payload: { url: `https://github.com/acme/${name}` },
    });
    expect(response.statusCode).toBe(201);
    await app.container.jobs.onIdle();

    return (response.json() as { id: string }).id;
  }

  async function readRepo(repoId: string) {
    const [repo] = await pg.handle.db.select().from(t.repos).where(eq(t.repos.id, repoId));

    return repo!;
  }

  /** The kinds of the jobs that were queued for the repository, in order. */
  async function listJobKinds(repoId: string) {
    const jobs = await pg.handle.db
      .select()
      .from(t.jobs)
      .where(sql`${t.jobs.payload}->>'repoId' = ${repoId}`);

    return jobs.map((job) => {
      return job.kind;
    }).sort();
  }

  it('saves the branch that git names after the first clone, and a later clone job leaves it', async () => {
    const git = new MockGitClient({ defaultBranch: 'trunk' });
    const app = await createApp(git);
    const repoId = await addRepo(app, 'branch-named');

    await expect(readRepo(repoId)).resolves.toMatchObject({ defaultBranch: 'trunk' });
    expect(await listJobKinds(repoId)).toEqual(['clone', INDEX_JOB_KIND].sort());

    git.getDefaultBranch = async () => {
      return 'renamed';
    };
    const before = await listJobKinds(repoId);
    const refresh = await app.inject({ method: 'POST', url: `/repos/${repoId}/refresh` });
    expect(refresh.statusCode).toBeLessThan(300);
    await app.container.jobs.onIdle();

    await expect(readRepo(repoId)).resolves.toMatchObject({ defaultBranch: 'trunk' });
    // One `clone` job, which queues the one index build.
    const after = await listJobKinds(repoId);
    expect(after).toHaveLength(before.length + 2);
    expect(after).toEqual([...before, 'clone', INDEX_JOB_KIND].sort());
  });

  it('keeps `main`, saves the path and queues the index job when git names no branch', async () => {
    const git = new MockGitClient();
    git.getDefaultBranch = async () => {
      throw new Error('no default branch');
    };
    const app = await createApp(git);

    const repoId = await addRepo(app, 'branch-unnamed');

    const repo = await readRepo(repoId);
    expect(repo.defaultBranch).toBe('main');
    expect(repo.clonePath).toBeTruthy();
    expect(await listJobKinds(repoId)).toEqual(['clone', INDEX_JOB_KIND].sort());
    const [clone] = await pg.handle.db
      .select()
      .from(t.jobs)
      .where(sql`${t.jobs.payload}->>'repoId' = ${repoId} and ${t.jobs.kind} = 'clone'`);
    expect(clone!.status).toBe('done');
  });
});
