/**
 * Manual resync — `RepoIntelService.resyncRepo`.
 *
 * Resync = fetch latest from origin (advance the clone), THEN delegate to the
 * incremental indexer. These tests assert the WIRING:
 *   - git.sync is called with the repo's `default_branch` before indexing
 *     (a resync, never a re-clone),
 *   - it degrades (never throws) when there's no clone or the fetch fails.
 *
 * The incremental slice itself is covered by indexer-pipeline.test.ts, so the
 * happy path here takes the cheap `sha_unchanged` branch — it exercises the
 * sync→delegate handoff without re-running the parse.
 */
import { describe, it, expect, onTestFinished, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RepoIntelService } from '../src/modules/repo-intel/service.js';
import { MockGitClient } from '../src/adapters/mocks.js';
import { INDEXER_VERSION } from '../src/modules/repo-intel/constants.js';
import type { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';
import type { IndexState } from '../src/modules/repo-intel/types.js';
import type { Container } from '../src/platform/container.js';

interface Basics {
  id: string;
  owner: string;
  name: string;
  defaultBranch: string;
  clonePath: string | null;
}

/** Build a service with a stubbed repository (no DB) + a MockGitClient. */
function makeService(opts: { basics: Basics | null; state?: IndexState | null; git: MockGitClient }) {
  let state = opts.state ?? null;
  const touched = { n: 0 };
  const savedStates: { status: string; stats: Record<string, unknown> }[] = [];
  const repo = {
    upsertIndexState: async (saved: { status: string; stats: Record<string, unknown> }) => {
      savedStates.push(saved);
    },
    deleteAllForRepo: async () => {},
    insertSymbols: async () => {},
    insertReferences: async () => {},
    replaceEdges: async () => {},
    resolveReferences: async () => {},
    replaceFileRank: async () => {},
    replaceFileFacts: async () => {},
    getRepoMapCandidates: async () => [],
    deleteRepoMapCache: async () => {},
    putRepoMapCache: async () => {},
    getRepoBasics: async () => opts.basics,
    tryGetIndexState: async () => state,
    touchIndexState: async () => {
      touched.n += 1;
      if (state) state = { ...state, updatedAt: new Date() };
    },
  } as unknown as RepoIntelRepository;

  const container = {
    git: opts.git,
    db: {}, // never queried — service.repo is overridden below
    depgraph: { buildEdges: async () => [] },
    tokenizer: { count: (text: string) => Math.ceil(text.length / 4) },
  } as unknown as Container;

  const service = new RepoIntelService(container);
  (service as unknown as { repo: RepoIntelRepository }).repo = repo;
  return { service, touched, savedStates, container, repo };
}

function stateAt(sha: string): IndexState {
  return {
    repoId: 'r1',
    status: 'full',
    filesIndexed: 3,
    filesSkipped: 0,
    durationMs: 1,
    lastIndexedSha: sha,
    indexerVersion: INDEXER_VERSION,
    updatedAt: new Date(),
  };
}

describe('RepoIntelService.resyncRepo', () => {
  it('fetches the default branch, then delegates to the incremental indexer', async () => {
    const git = new MockGitClient({ head: 'sha-1', syncedHead: 'sha-1' });
    const { service, touched } = makeService({
      basics: { id: 'r1', owner: 'acme', name: 'app', defaultBranch: 'develop', clonePath: '/mock/clone' },
      state: stateAt('sha-1'),
      git,
    });

    const result = await service.resyncRepo('r1');

    // Resync advanced the clone against the repo's own default branch…
    expect(git.syncs).toHaveLength(1);
    expect(git.syncs[0]!.branch).toBe('develop');
    // …and the incremental pass ran (sha unchanged → touched, no error).
    expect(result.reason).toBe('sha_unchanged');
    expect(touched.n).toBe(1);
  });

  it('degrades to no_clone WITHOUT fetching when the repo is not cloned', async () => {
    const git = new MockGitClient({});
    const { service } = makeService({
      basics: { id: 'r1', owner: 'acme', name: 'app', defaultBranch: 'main', clonePath: null },
      git,
    });

    const result = await service.resyncRepo('r1');

    expect(result.status).toBe('degraded');
    expect(result.reason).toBe('no_clone');
    expect(git.syncs).toHaveLength(0);
  });

  it.each(['partial', 'degraded', 'failed'] as const)(
    'rebuilds a `%s` index in full, also without new commits',
    async (status) => {
      const clonePath = await mkdtemp(join(tmpdir(), 'repo-intel-resync-'));
      onTestFinished(async () => {
        await rm(clonePath, { recursive: true, force: true });
      });
      await writeFile(join(clonePath, 'a.ts'), 'export function go() {}\n');
      const git = new MockGitClient({ head: 'sha-1', syncedHead: 'sha-1' });
      const { service, touched, savedStates } = makeService({
        basics: { id: 'r1', owner: 'acme', name: 'app', defaultBranch: 'main', clonePath },
        state: { ...stateAt('sha-1'), status },
        git,
      });

      const result = await service.resyncRepo('r1');

      expect(git.syncs).toHaveLength(1);
      expect(result.status).toBe('full');
      expect(savedStates.map((saved) => saved.status)).toEqual(['full']);
      expect(touched.n).toBe(0);
    },
  );

  it('hands its logger to the run it starts', async () => {
    const clonePath = await mkdtemp(join(tmpdir(), 'repo-intel-resync-'));
    onTestFinished(async () => {
      await rm(clonePath, { recursive: true, force: true });
    });
    await writeFile(join(clonePath, 'a.ts'), 'export function go() {}\n');
    const logger = { error: vi.fn() };
    const failure = new Error("The import graph couldn't be built");
    const { container, repo } = makeService({
      basics: { id: 'r1', owner: 'acme', name: 'app', defaultBranch: 'main', clonePath },
      state: { ...stateAt('sha-1'), status: 'partial' },
      git: new MockGitClient({ head: 'sha-1', syncedHead: 'sha-1' }),
    });
    (container as unknown as { depgraph: unknown }).depgraph = {
      buildEdges: async () => {
        throw failure;
      },
    };
    const service = new RepoIntelService(container, logger);
    (service as unknown as { repo: RepoIntelRepository }).repo = repo;

    await service.resyncRepo('r1');

    expect(logger.error.mock.calls).toEqual([[{ err: failure, repoId: 'r1' }, expect.any(String)]]);
  });

  it('saves a state row that says there is no clone', async () => {
    const { service, savedStates } = makeService({
      basics: { id: 'r1', owner: 'acme', name: 'app', defaultBranch: 'main', clonePath: null },
      git: new MockGitClient({}),
    });

    await service.resyncRepo('r1');

    expect(savedStates).toHaveLength(1);
    expect(savedStates[0]!.status).toBe('degraded');
    expect(savedStates[0]!.stats.reason).toBe('no_clone');
  });

  it('degrades to sync_failed (never throws) when the fetch errors', async () => {
    const git = new MockGitClient({});
    git.sync = async () => {
      throw new Error('network down');
    };
    const { service } = makeService({
      basics: { id: 'r1', owner: 'acme', name: 'app', defaultBranch: 'main', clonePath: '/mock/clone' },
      git,
    });

    const result = await service.resyncRepo('r1');

    expect(result.status).toBe('degraded');
    expect(result.reason).toMatch(/^sync_failed:/);
  });
});
