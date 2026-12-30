/**
 * `RepoIntelService.resyncRepo`: ask git for the default branch, advance the clone
 * to it, save the name, then index. A failure throws `ResyncFailedError` with one
 * of three reasons. The repository is a fake, so no database is used.
 *
 * The incremental slice itself is covered by indexer-pipeline.test.ts, so the
 * simplest success takes the cheap `sha_unchanged` branch.
 */
import { describe, it, expect, onTestFinished, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RepoIntelService } from '../src/modules/repo-intel/service.js';
import { ResyncFailedError } from '../src/modules/repo-intel/resyncs.js';
import { MockGitClient, type MockGitOptions } from '../src/adapters/mocks.js';
import { INDEXER_VERSION } from '../src/modules/repo-intel/constants.js';
import type { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';
import type { IndexState } from '../src/modules/repo-intel/types.js';
import type { Container } from '../src/platform/container.js';

/** Stands for an error that names local paths, which must not leave the server. */
const ORIGINAL = Object.assign(new Error("fatal: couldn't write /srv/clones/acme/app"), {
  code: 'ECONNRESET',
  status: 503,
});

async function createClone(): Promise<string> {
  const clonePath = await mkdtemp(join(tmpdir(), 'repo-intel-resync-'));
  onTestFinished(async () => {
    await rm(clonePath, { recursive: true, force: true });
  });
  await writeFile(join(clonePath, 'a.ts'), 'export function go() {}\n');

  return clonePath;
}

function stateAt(sha: string, status: IndexState['status'] = 'full'): IndexState {
  return {
    repoId: 'r1',
    status,
    filesIndexed: 3,
    filesSkipped: 0,
    durationMs: 1,
    lastIndexedSha: sha,
    indexerVersion: INDEXER_VERSION,
    updatedAt: new Date(),
  };
}

interface SetupOptions {
  /** `null` for a repository that isn't cloned. */
  clonePath?: string | null;
  state?: IndexState | null;
  git?: MockGitOptions;
}

/** A service over a fake repository and `MockGitClient`, which notes what it did. */
async function setup(options: SetupOptions = {}) {
  const clonePath = options.clonePath === undefined ? await createClone() : options.clonePath;
  const git = new MockGitClient({
    head: 'sha-1',
    syncedHead: 'sha-1',
    defaultBranch: 'trunk',
    ...options.git,
  });
  const state = options.state === undefined ? stateAt('sha-1') : options.state;
  const steps: string[] = [];
  const savedStates: { status: string; stats: Record<string, unknown> }[] = [];
  const savedBranches: string[] = [];
  let touches = 0;

  const sync = git.sync.bind(git);
  git.sync = async (ref, branch) => {
    steps.push('sync');

    return sync(ref, branch);
  };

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
    getRepoMapCandidates: async () => {
      return [];
    },
    deleteRepoMapCache: async () => {},
    putRepoMapCache: async () => {},
    getRepoBasics: async () => {
      // The saved branch is one that git never names.
      return { id: 'r1', owner: 'acme', name: 'app', defaultBranch: 'saved-branch', clonePath };
    },
    tryGetIndexState: async () => {
      return state;
    },
    touchIndexState: async () => {
      touches += 1;
    },
    saveDefaultBranch: async (_repoId: string, branch: string) => {
      steps.push('save branch');
      savedBranches.push(branch);
    },
  };

  const container = {
    git,
    db: {},
    depgraph: { buildEdges: async () => {
      return [];
    } },
    tokenizer: { count: (text: string) => {
      return Math.ceil(text.length / 4);
    } },
  };
  const logger = { error: vi.fn() };
  const service = new RepoIntelService(container as unknown as Container, logger);
  (service as unknown as { repo: RepoIntelRepository }).repo = repo as unknown as RepoIntelRepository;

  return {
    service,
    git,
    repo,
    container,
    logger,
    steps,
    savedStates,
    savedBranches,
    countTouches: () => {
      return touches;
    },
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function catchError(run: Promise<unknown>): Promise<ResyncFailedError> {
  return run.then(
    () => {
      throw new Error('The re-sync was expected to fail');
    },
    (error: ResyncFailedError) => {
      return error;
    },
  );
}

/** Our own error only: nothing of the original one travels with it. */
function expectOwnError(error: ResyncFailedError) {
  expect(error).toBeInstanceOf(ResyncFailedError);
  expect(error).not.toHaveProperty('cause');
  expect(error).not.toHaveProperty('code');
  expect(error).not.toHaveProperty('status');
  expect(error.message).not.toContain('/srv');
}

describe('RepoIntelService.resyncRepo: success', () => {
  it('syncs the branch that git names, not the saved one, then saves that name', async () => {
    const run = await setup();

    const result = await run.service.resyncRepo('r1');

    expect(run.git.syncs.map((sync) => {
      return sync.branch;
    })).toEqual(['trunk']);
    expect(run.savedBranches).toEqual(['trunk']);
    expect(run.steps).toEqual(['sync', 'save branch']);
    expect(result.reason).toBe('sha_unchanged');
    expect(run.countTouches()).toBe(1);
  });

  it.each(['partial', 'degraded', 'failed'] as const)(
    'rebuilds a `%s` index in full, also without new commits',
    async (status) => {
      const run = await setup({ state: stateAt('sha-1', status) });

      const result = await run.service.resyncRepo('r1');

      expect(run.git.syncs).toHaveLength(1);
      expect(result.status).toBe('full');
      // The mark first, then the result.
      expect(run.savedStates.map((saved) => {
        return saved.status;
      })).toEqual(['failed', 'full']);
      expect(run.countTouches()).toBe(0);
    },
  );

  it('counts an index that was built but is incomplete as a success', async () => {
    const run = await setup({ state: stateAt('sha-1', 'partial') });
    run.container.depgraph.buildEdges = async () => {
      throw ORIGINAL;
    };

    await expect(run.service.resyncRepo('r1')).resolves.toMatchObject({ status: 'partial' });
    // The pipeline that it starts gets its logger.
    expect(run.logger.error.mock.calls).toEqual([[{ err: ORIGINAL, repoId: 'r1' }, expect.any(String)]]);
  });
});

describe('RepoIntelService.resyncRepo: failures', () => {
  const DOWNLOADS: [string, (run: Setup) => void][] = [
    [
      'no default branch is found',
      (run) => {
        run.git.getDefaultBranch = async () => {
          throw ORIGINAL;
        };
      },
    ],
    [
      'the download fails',
      (run) => {
        run.git.sync = async () => {
          throw ORIGINAL;
        };
      },
    ],
  ];

  it.each(DOWNLOADS)('is `download_failed`, saving nothing, when %s', async (_name, breakStep) => {
    const run = await setup();
    breakStep(run);

    const error = await catchError(run.service.resyncRepo('r1'));

    expect(error.reason).toBe('download_failed');
    expectOwnError(error);
    expect(run.git.syncs).toEqual([]);
    expect(run.savedBranches).toEqual([]);
    expect(run.savedStates).toEqual([]);
    expect(run.logger.error.mock.calls).toEqual([
      [{ err: ORIGINAL, repoId: 'r1', reason: 'download_failed' }, expect.any(String)],
    ]);
  });

  const BEFORE_AND_AFTER_DOWNLOAD: [string, (run: Setup) => void, number][] = [
    [
      'the database fails before the download',
      (run) => {
        run.repo.getRepoBasics = async () => {
          throw ORIGINAL;
        };
      },
      0,
    ],
    [
      'git cannot say whether there is a clone',
      (run) => {
        run.git.hasClone = async () => {
          throw ORIGINAL;
        };
      },
      0,
    ],
    [
      'the branch cannot be saved',
      (run) => {
        run.repo.saveDefaultBranch = async () => {
          throw ORIGINAL;
        };
      },
      1,
    ],
    [
      'the saved index state cannot be read, before a build starts',
      (run) => {
        run.repo.tryGetIndexState = async () => {
          throw ORIGINAL;
        };
      },
      1,
    ],
  ];

  it.each(BEFORE_AND_AFTER_DOWNLOAD)(
    'is `index_build_failed`, with the original error in the log only, when %s',
    async (_name, breakStep, syncs) => {
      const run = await setup();
      breakStep(run);

      const error = await catchError(run.service.resyncRepo('r1'));

      expect(error.reason).toBe('index_build_failed');
      expectOwnError(error);
      // The downloaded code stays: nothing moves the clone again.
      expect(run.git.syncs).toHaveLength(syncs);
      expect(run.logger.error.mock.calls).toEqual([
        [{ err: ORIGINAL, repoId: 'r1', reason: 'index_build_failed' }, expect.any(String)],
      ]);
    },
  );

  it('is `index_build_failed`, leaving the downloaded code, when a started build throws on an insert', async () => {
    const run = await setup({ state: stateAt('sha-1', 'partial') });
    run.repo.insertSymbols = async () => {
      throw ORIGINAL;
    };

    const error = await catchError(run.service.resyncRepo('r1'));

    expect(error.reason).toBe('index_build_failed');
    expectOwnError(error);
    // The build saved its mark, and no result after it.
    expect(run.savedStates.map((saved) => {
      return saved.status;
    })).toEqual(['failed']);
    // The downloaded code stays: nothing moves the clone again.
    expect(run.git.syncs).toHaveLength(1);
    expect(run.git.cloned).toEqual([]);
    expect(run.logger.error.mock.calls).toEqual([
      [{ err: ORIGINAL, repoId: 'r1', reason: 'index_build_failed' }, expect.any(String)],
    ]);
  });

  const BUILDS: [string, IndexState['status']][] = [
    ['a full build', 'partial'],
    ['an incremental build', 'full'],
  ];

  it.each(BUILDS)('is `index_build_failed` when git cannot read the commit in %s', async (_name, status) => {
    const run = await setup({ state: stateAt('sha-1', status) });
    run.git.currentHead = async () => {
      throw ORIGINAL;
    };

    const error = await catchError(run.service.resyncRepo('r1'));

    expect(error.reason).toBe('index_build_failed');
    expectOwnError(error);
    expect(run.savedStates).toEqual([]);
    expect(run.git.syncs).toHaveLength(1);
  });

  it.each(BUILDS)('is `index_build_failed` when the clone folder cannot be listed in %s', async (_name, status) => {
    const run = await setup({
      clonePath: join(tmpdir(), 'repo-intel-resync-missing', 'gone'),
      state: stateAt('sha-old', status),
      git: { diffNameOnly: ['a.ts'] },
    });

    const error = await catchError(run.service.resyncRepo('r1'));

    expect(error.reason).toBe('index_build_failed');
    expect(run.savedStates).toEqual([]);
    expect(run.git.syncs).toHaveLength(1);
  });

  it('is `not_cloned`, without a download, and saves that for a repository without a clone path', async () => {
    const run = await setup({ clonePath: null });

    const error = await catchError(run.service.resyncRepo('r1'));

    expect(error.reason).toBe('not_cloned');
    expectOwnError(error);
    expect(run.git.syncs).toEqual([]);
    expect(run.savedStates).toHaveLength(1);
    expect(run.savedStates[0]).toMatchObject({ status: 'degraded', stats: { reason: 'no_clone' } });
  });

  it('is `not_cloned`, saving nothing, when the clone was deleted from disk', async () => {
    const run = await setup({ git: { isCloned: false } });

    const error = await catchError(run.service.resyncRepo('r1'));

    expect(error.reason).toBe('not_cloned');
    expectOwnError(error);
    expect(run.git.syncs).toEqual([]);
    expect(run.savedBranches).toEqual([]);
    expect(run.savedStates).toEqual([]);
    expect(run.logger.error).toHaveBeenCalledTimes(1);
  });
});
