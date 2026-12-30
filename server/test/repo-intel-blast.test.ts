/**
 * `repoIntel.getBlastRadius` over a fake repository: who counts as a caller, what
 * is reached through the caller files, and what an incomplete index answers.
 */
import { describe, it, expect, vi } from 'vitest';
import { RepoIntelService } from '../src/modules/repo-intel/service.js';
import { INDEXER_VERSION } from '../src/modules/repo-intel/constants.js';
import type { IndexState } from '../src/modules/repo-intel/types.js';
import { runningIndexBuilds } from '../src/modules/repo-intel/index-builds.js';
import type { Container } from '../src/platform/container.js';

interface FakeSymbol {
  path: string;
  name: string;
  line?: number;
}

interface FakeReference {
  fromPath: string;
  toSymbol: string;
  declFile: string;
  line: number;
  rank?: number;
}

interface FakeIndex {
  state?: Partial<IndexState> | null;
  symbols?: FakeSymbol[];
  references?: FakeReference[];
  /** `[importer, imported]`. */
  imports?: [string, string][];
  facts?: Record<string, { endpoints?: string[]; crons?: string[] }>;
  /** Files that have a rank row, which means they are indexed. */
  rankedFiles?: string[];
  isSwitchedOff?: boolean;
}

function createService(index: FakeIndex) {
  const codeIndex = { symbols: vi.fn(), references: vi.fn() };
  const state =
    index.state === null
      ? null
      : {
          repoId: 'r1',
          status: 'full' as const,
          lastIndexedSha: 'abc123',
          indexerVersion: INDEXER_VERSION,
          ...index.state,
        };

  const repository = {
    tryGetIndexState: async () => state,
    getSymbolRows: async (_repoId: string, paths: string[]) => {
      return (index.symbols ?? [])
        .filter((symbol) => paths.includes(symbol.path))
        .map((symbol) => ({ ...symbol, kind: 'function', line: symbol.line ?? 1 }));
    },
    getResolvedCallers: async (_repoId: string, declFiles: string[], names: string[]) => {
      return (index.references ?? [])
        .filter((reference) => declFiles.includes(reference.declFile) && names.includes(reference.toSymbol))
        .map((reference) => ({ ...reference, rank: reference.rank ?? 0 }));
    },
    getImporters: async (_repoId: string, files: string[]) => {
      return (index.imports ?? [])
        .filter(([, imported]) => files.includes(imported))
        .map(([fromFile, toFile]) => ({ fromFile, toFile }));
    },
    getFileFacts: async (_repoId: string, files: string[]) => {
      return files
        .filter((file) => index.facts?.[file])
        .map((file) => ({ filePath: file, endpoints: [], crons: [], ...index.facts![file] }));
    },
    getFileRankFor: async (_repoId: string, paths: string[]) => {
      return paths.filter((path) => index.rankedFiles?.includes(path)).map((path) => ({ path, percentile: 1 }));
    },
  };

  const container = {
    config: { repoIntelEnabled: !index.isSwitchedOff },
    codeIndex,
    db: {},
  } as unknown as Container;
  const service = new RepoIntelService(container);
  (service as unknown as { repo: unknown }).repo = repository;

  return { service, codeIndex, repository };
}

/** One caller per file, each from its own function. */
function listReferences(count: number, toSymbol: string, declFile: string): FakeReference[] {
  return Array.from({ length: count }, (_, number) => {
    return { fromPath: `src/use-${toSymbol}-${number}.ts`, toSymbol, declFile, line: 3, rank: count - number };
  });
}

describe('getBlastRadius: callers', () => {
  it('keeps 20 callers per symbol and counts them all', async () => {
    const { service } = createService({
      symbols: [
        { path: 'src/a.ts', name: 'busy' },
        { path: 'src/a.ts', name: 'quiet' },
      ],
      references: [...listReferences(25, 'busy', 'src/a.ts'), ...listReferences(1, 'quiet', 'src/a.ts')],
    });

    const blast = await service.getBlastRadius('r1', ['src/a.ts']);

    expect(blast.callers.filter((caller) => caller.viaSymbol === 'busy')).toHaveLength(20);
    expect(blast.callers.filter((caller) => caller.viaSymbol === 'quiet')).toHaveLength(1);
    expect(blast.changedSymbols).toEqual([
      { file: 'src/a.ts', name: 'busy', kind: 'function', callerCount: 25 },
      { file: 'src/a.ts', name: 'quiet', kind: 'function', callerCount: 1 },
    ]);
  });

  it('marks tests and lists them after all others, so they push no caller out', async () => {
    const testCallers = ['test/go.ts', 'src/go.test.ts'].map((fromPath) => {
      return { fromPath, toSymbol: 'go', declFile: 'src/a.ts', line: 1, rank: 1000 };
    });
    const { service } = createService({
      symbols: [{ path: 'src/a.ts', name: 'go' }],
      references: [...testCallers, ...listReferences(19, 'go', 'src/a.ts')],
    });

    const blast = await service.getBlastRadius('r1', ['src/a.ts']);

    expect(blast.callers).toHaveLength(20);
    expect(blast.callers.slice(0, 19).every((caller) => !caller.isTest)).toBe(true);
    expect(blast.callers[19]!.isTest).toBe(true);
    expect(blast.changedSymbols[0]!.callerCount).toBe(21);
  });

  it('keeps apart the callers of two changed files with the same symbol name', async () => {
    const { service } = createService({
      symbols: [
        { path: 'src/a.ts', name: 'format' },
        { path: 'src/b.ts', name: 'format' },
      ],
      references: [
        { fromPath: 'src/use-a.ts', toSymbol: 'format', declFile: 'src/a.ts', line: 4 },
        { fromPath: 'src/use-b.ts', toSymbol: 'format', declFile: 'src/b.ts', line: 7 },
        // The file that declares it is never one of its callers.
        { fromPath: 'src/a.ts', toSymbol: 'format', declFile: 'src/a.ts', line: 9 },
      ],
    });

    const blast = await service.getBlastRadius('r1', ['src/a.ts', 'src/b.ts']);

    expect(blast.callers.map((caller) => [caller.viaFile, caller.file, caller.line])).toEqual([
      ['src/a.ts', 'src/use-a.ts', 4],
      ['src/b.ts', 'src/use-b.ts', 7],
    ]);
    expect(blast.changedSymbols.map((symbol) => symbol.callerCount)).toEqual([1, 1]);
  });
});

describe('getBlastRadius: endpoints and cron jobs', () => {
  it('takes them from the caller file and its importers, not further and not from tests', async () => {
    const { service } = createService({
      symbols: [{ path: 'src/a.ts', name: 'go' }],
      references: [{ fromPath: 'src/service.ts', toSymbol: 'go', declFile: 'src/a.ts', line: 2 }],
      imports: [
        ['src/routes.ts', 'src/service.ts'],
        ['src/app.ts', 'src/routes.ts'],
        ['test/routes.test.ts', 'src/service.ts'],
      ],
      facts: {
        'src/service.ts': { crons: ['0 3 * * *'] },
        'src/routes.ts': { endpoints: ['GET /one-step'] },
        'src/app.ts': { endpoints: ['GET /three-steps'], crons: ['0 4 * * *'] },
        'test/routes.test.ts': { endpoints: ['GET /from-a-test'] },
      },
    });

    const blast = await service.getBlastRadius('r1', ['src/a.ts']);

    expect(blast.factsByFile).toEqual({
      'src/service.ts': { endpoints: ['GET /one-step'], crons: ['0 3 * * *'] },
    });
    expect(blast.impactedEndpoints).toEqual(['GET /one-step']);
  });
});

describe('getBlastRadius: an index that is missing or incomplete', () => {
  const CONTENT: FakeIndex = {
    symbols: [{ path: 'src/a.ts', name: 'go' }],
    references: [{ fromPath: 'src/use.ts', toSymbol: 'go', declFile: 'src/a.ts', line: 2 }],
  };

  it.each<[string, FakeIndex, boolean, string | undefined, number]>([
    ['full', {}, false, undefined, 1],
    ['partial', { state: { status: 'partial' } }, true, 'index_partial', 1],
    [
      'partial with its own reason',
      { state: { status: 'partial', degradedReason: 'repo_too_large' } },
      true,
      'repo_too_large',
      1,
    ],
    ['degraded', { state: { status: 'degraded', degradedReason: 'no_data' } }, true, 'no_data', 0],
    ['failed', { state: { status: 'failed', degradedReason: 'index_failed' } }, true, 'index_failed', 0],
    ['of an older version', { state: { indexerVersion: INDEXER_VERSION - 1 } }, true, 'index_partial', 1],
    [
      'of an older version with its own reason',
      { state: { status: 'partial', degradedReason: 'repo_too_large', indexerVersion: INDEXER_VERSION - 1 } },
      true,
      'repo_too_large',
      1,
    ],
    ['never saved', { state: null }, true, 'no_data', 0],
    ['switched off', { isSwitchedOff: true }, true, 'flag_off', 0],
  ])('%s: answers from the saved index only', async (_name, index, degraded, reason, callerCount) => {
    const { service, codeIndex } = createService({ ...CONTENT, ...index });

    const blast = await service.getBlastRadius('r1', ['src/a.ts']);

    expect(blast.degraded).toBe(degraded);
    expect(blast.reason).toBe(reason);
    expect(blast.callers).toHaveLength(callerCount);
    expect(codeIndex.symbols).not.toHaveBeenCalled();
    expect(codeIndex.references).not.toHaveBeenCalled();
  });

  it('throws when the state cannot be read, while `getIndexState` still degrades', async () => {
    const failure = new Error('connection lost');
    const db = {
      select: () => {
        throw failure;
      },
    };
    const service = new RepoIntelService({ config: { repoIntelEnabled: true }, db } as unknown as Container);

    await expect(service.getBlastRadius('r1', ['src/a.ts'])).rejects.toBe(failure);
    await expect(service.getIndexState('r1')).resolves.toMatchObject({ degraded: true, degradedReason: 'no_data' });
  });

  it('lists the changed code files that the index does not have', async () => {
    const { service } = createService({ rankedFiles: ['src/known.ts'] });

    const blast = await service.getBlastRadius('r1', ['src/known.ts', 'src/added.ts', 'docs/added.md']);

    expect(blast.notIndexedFiles).toEqual(['src/added.ts']);
  });

  it('still says which commit was indexed for a PR without saved files', async () => {
    const { service } = createService({});

    const blast = await service.getBlastRadius('r1', []);

    expect(blast.indexStatus).toBe('full');
    expect(blast.indexedSha).toBe('abc123');
  });
});

describe('getBlastRadius: while a build replaces the index', () => {
  const CONTENT: FakeIndex = {
    symbols: [{ path: 'src/a.ts', name: 'go' }],
    references: [{ fromPath: 'src/use.ts', toSymbol: 'go', declFile: 'src/a.ts', line: 2 }],
  };
  const SAVED_MARK: Partial<IndexState> = { status: 'failed', lastIndexedSha: '', degradedReason: 'index_failed' };
  const BEFORE: IndexState = {
    repoId: 'r1',
    status: 'full',
    lastIndexedSha: 'sha-before',
    filesIndexed: 1,
    filesSkipped: 0,
    durationMs: 1,
    indexerVersion: INDEXER_VERSION,
    updatedAt: new Date(0),
  };

  it('gives an empty map without a commit for a saved `failed` state', async () => {
    const { service } = createService({ ...CONTENT, state: SAVED_MARK });

    const blast = await service.getBlastRadius('r1', ['src/a.ts']);

    expect(blast).toMatchObject({ reason: 'index_failed', indexedSha: null, callers: [], changedSymbols: [] });
  });

  it.each(['before the read', 'between the two looks at the memory'] as const)(
    'uses the kept state when the build starts %s',
    async (moment) => {
      const { service, repository } = createService({ ...CONTENT, state: SAVED_MARK });
      let finishBuild: () => void = () => {};
      const startBuild = () => {
        return runningIndexBuilds.run('r1', () => {
          return new Promise<void>((resolve) => {
            finishBuild = resolve;
          });
        });
      };
      let build: Promise<void> | undefined;
      const keepBefore = () => {
        build = startBuild();
        runningIndexBuilds.keepState('r1', BEFORE);
      };

      if (moment === 'before the read') {
        keepBefore();
      } else {
        const readSaved = repository.tryGetIndexState;
        repository.tryGetIndexState = async () => {
          // The memory was empty at the first look, and the database already has the mark.
          keepBefore();

          return readSaved();
        };
      }

      try {
        const blast = await service.getBlastRadius('r1', ['src/a.ts']);

        expect(blast.reason).toBeUndefined();
        expect(blast.indexedSha).toBe('sha-before');
        expect(blast.callers).toHaveLength(1);
      } finally {
        finishBuild();
        await build;
      }
    },
  );
});
