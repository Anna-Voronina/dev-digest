/**
 * T2.2 — full + incremental pipeline tests.
 *
 * No real DB. Uses a small in-memory `RepoIntelRepository` stub so the focus
 * stays on pipeline flow:
 *   - runFullIndex over a tmpdir clone → expected symbols/references persisted,
 *     repo_index_state stamped 'full' on a clean pass (T3: graph/rank/map ran
 *     via stubbed depgraph+tokenizer), unsupported / oversize files counted.
 *   - runIncremental flow branches:
 *       * indexer-version mismatch → delegates to full
 *       * sha unchanged             → touchIndexState, no file work
 *       * empty supported intersection → advanceSha
 *       * normal slice              → delete + reparse + upsert
 *       * over-threshold diff       → delegates to full
 *
 * Full-DB persistence is covered by integration.test.ts (Docker-gated).
 */
import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { chmod, mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFullIndex } from '../src/modules/repo-intel/pipeline/full.js';
import { runIncremental } from '../src/modules/repo-intel/pipeline/incremental.js';
import type { RepoIntelRepository } from '../src/modules/repo-intel/repository.js';
import { INDEXER_VERSION } from '../src/modules/repo-intel/constants.js';
import type { IndexState } from '../src/modules/repo-intel/types.js';
import type { Container } from '../src/platform/container.js';

// ---------------------------------------------------------------------------
// In-memory repository stub — matches RepoIntelRepository's surface.
// ---------------------------------------------------------------------------

interface RepoBasics {
  id: string;
  owner: string;
  name: string;
  clonePath: string | null;
}

function makeRepoStub(opts: {
  basics: RepoBasics | null;
  initialState?: IndexState | null;
}) {
  const symbols: unknown[] = [];
  const references: unknown[] = [];
  let state: IndexState | null = opts.initialState ?? null;
  let stats: Record<string, unknown> = {};
  /** What the pipeline wrote after the graph step, by repository method. */
  const writes = {
    fileRank: [] as { filePath: string }[],
    facts: [] as { filePath: string; endpoints: string[] }[],
    repoMaps: 0,
    deletedFiles: [] as string[],
    patchedFiles: [] as string[],
    /** The repository calls that delete rows of the whole repo. */
    cleared: [] as string[],
    resolveOptions: [] as { reset: boolean }[],
  };

  const stub = {
    getRepoBasics: async () => opts.basics,
    tryGetIndexState: async () => state,
    deleteAllForRepo: async () => {
      writes.cleared.push('symbols and references');
      symbols.length = 0;
      references.length = 0;
    },
    deleteForFiles: async (_repoId: string, paths: string[]) => {
      writes.deletedFiles.push(...paths);
      const set = new Set(paths);
      for (let i = symbols.length - 1; i >= 0; i--) {
        if (set.has((symbols[i] as { path: string }).path)) symbols.splice(i, 1);
      }
      for (let i = references.length - 1; i >= 0; i--) {
        if (set.has((references[i] as { fromPath: string }).fromPath)) {
          references.splice(i, 1);
        }
      }
    },
    insertSymbols: async (rows: unknown[]) => {
      symbols.push(...rows);
    },
    insertReferences: async (rows: unknown[]) => {
      references.push(...rows);
    },
    upsertIndexState: async (s: {
      repoId: string;
      lastIndexedSha: string;
      indexerVersion: number;
      status: 'full' | 'partial' | 'degraded' | 'failed';
      filesIndexed: number;
      filesSkipped: number;
      stats: Record<string, unknown>;
    }) => {
      stats = s.stats;
      state = {
        repoId: s.repoId,
        status: s.status,
        filesIndexed: s.filesIndexed,
        filesSkipped: s.filesSkipped,
        durationMs:
          typeof s.stats.durationMs === 'number' ? (s.stats.durationMs as number) : 0,
        reason: typeof s.stats.reason === 'string' ? (s.stats.reason as string) : undefined,
        lastIndexedSha: s.lastIndexedSha,
        indexerVersion: s.indexerVersion,
        updatedAt: new Date(),
      };
    },
    touchIndexState: async () => {
      if (state) state = { ...state, updatedAt: new Date() };
    },
    advanceSha: async (_id: string, sha: string) => {
      if (state) state = { ...state, lastIndexedSha: sha, updatedAt: new Date() };
    },
    // T3 writes/reads — no-op/in-memory; persistence is covered by integration.
    replaceEdges: async (_repoId: string, rows: unknown[]) => {
      if (rows.length === 0) writes.cleared.push('edges');
    },
    replaceFileRank: async (_repoId: string, rows: { filePath: string }[]) => {
      if (rows.length === 0) writes.cleared.push('ranks');
      writes.fileRank = rows;
    },
    replaceFileFacts: async (_repoId: string, rows: { filePath: string; endpoints: string[] }[]) => {
      if (rows.length === 0) writes.cleared.push('facts');
      writes.facts = rows;
    },
    patchFileFacts: async (
      _repoId: string,
      files: string[],
      rows: { filePath: string; endpoints: string[] }[],
    ) => {
      writes.patchedFiles = files;
      writes.facts = rows;
    },
    resolveReferences: async (_repoId: string, options: { reset: boolean }) => {
      writes.resolveOptions.push(options);
    },
    getRepoMapCandidates: async () => [],
    deleteRepoMapCache: async () => {
      writes.cleared.push('repo map');
    },
    putRepoMapCache: async () => {
      writes.repoMaps += 1;
    },
  };

  // The pipeline calls these via the typed repository; the stub satisfies the
  // structural shape. `unknown as` keeps the test isolated from the class's
  // private fields without leaking type-erased anys into the pipeline code.
  return {
    repo: stub as unknown as RepoIntelRepository,
    symbols,
    references,
    getState: () => state,
    getStats: () => stats,
    writes,
  };
}

// Minimal Container — only the fields the pipeline reads.
interface MiniGit {
  currentHead: () => Promise<string>;
  diffNameOnly: (
    ref: { owner: string; name: string },
    base: string,
    head: string,
  ) => Promise<string[]>;
}
function makeContainer(git: MiniGit): Container {
  return {
    git,
    // T3 adapters — stubbed: empty graph (rank degrades to flat) + char/4 tokens.
    depgraph: { buildEdges: async () => [] },
    tokenizer: { count: (text: string) => Math.ceil(text.length / 4) },
  } as unknown as Container;
}

async function writeFileAt(root: string, rel: string, contents: string): Promise<void> {
  const full = join(root, rel);
  const slash = full.lastIndexOf('/');
  if (slash > 0) await mkdir(full.slice(0, slash), { recursive: true });
  await writeFile(full, contents);
}

/** A saved `full` index at an older commit, so an incremental run has one slice to do. */
function createFullState(): IndexState {
  return {
    repoId: 'r1',
    status: 'full',
    filesIndexed: 1,
    filesSkipped: 0,
    durationMs: 1,
    lastIndexedSha: 'sha-old',
    indexerVersion: INDEXER_VERSION,
    updatedAt: new Date(0),
  };
}

// ---------------------------------------------------------------------------
// runFullIndex
// ---------------------------------------------------------------------------

describe('runFullIndex', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'repo-intel-full-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('walks, parses, persists, and stamps status="full" with INDEXER_VERSION', async () => {
    await writeFileAt(
      root,
      'src/util.ts',
      `export function alpha(x: number) { return x + 1; }\nexport function beta() { return alpha(2); }\n`,
    );
    await writeFileAt(
      root,
      'src/caller.ts',
      `import { alpha } from './util';\nexport function caller() { return alpha(10); }\n`,
    );
    // ignored extensions
    await writeFileAt(root, 'README.md', '# nope');

    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
    });
    const container = makeContainer({
      currentHead: async () => 'sha-head',
      diffNameOnly: async () => [],
    });

    const result = await runFullIndex(container, stub.repo, { repoId: 'r1' });

    // Clean pass (no soft-budget / graph failure / parse errors) → 'full' (T3).
    expect(result.status).toBe('full');
    expect(result.filesIndexed).toBe(2);
    expect(result.filesSkipped).toBe(0);

    // Symbols include functions from both files.
    const symbolNames = stub.symbols.map((s) => (s as { name: string }).name).sort();
    expect(symbolNames).toContain('alpha');
    expect(symbolNames).toContain('beta');
    expect(symbolNames).toContain('caller');

    // References include `alpha` called from both files.
    const refNames = stub.references.map((r) => (r as { toSymbol: string }).toSymbol);
    expect(refNames).toContain('alpha');

    // Index state persisted with the expected shape.
    const state = stub.getState();
    expect(state).not.toBeNull();
    expect(state!.lastIndexedSha).toBe('sha-head');
    expect(state!.indexerVersion).toBe(INDEXER_VERSION);
    expect(state!.status).toBe('full');
    expect(state!.filesIndexed).toBe(2);
  });

  it('returns degraded when the repo has no clonePath (writes a degraded state row)', async () => {
    const stub = makeRepoStub({
      basics: { id: 'r2', owner: 'acme', name: 'app', clonePath: null },
    });
    const container = makeContainer({
      currentHead: async () => '',
      diffNameOnly: async () => [],
    });

    const result = await runFullIndex(container, stub.repo, { repoId: 'r2' });
    expect(result.status).toBe('degraded');
    expect(result.reason).toBe('no_clone');

    const state = stub.getState();
    expect(state).not.toBeNull();
    expect(state!.status).toBe('degraded');
  });

  it('returns degraded when the repo is missing (no row to write)', async () => {
    const stub = makeRepoStub({ basics: null });
    const container = makeContainer({
      currentHead: async () => '',
      diffNameOnly: async () => [],
    });

    const result = await runFullIndex(container, stub.repo, { repoId: 'missing' });
    expect(result.status).toBe('degraded');
    expect(result.reason).toBe('repo_not_found');
    expect(stub.getState()).toBeNull();
  });

  const EVERY_KIND = ['symbols and references', 'edges', 'ranks', 'facts', 'repo map'];

  async function runOn(clonePath: string) {
    const stub = makeRepoStub({ basics: { id: 'r3', owner: 'acme', name: 'app', clonePath } });
    const container = makeContainer({
      currentHead: async () => 'sha-empty',
      diffNameOnly: async () => [],
    });
    const result = await runFullIndex(container, stub.repo, { repoId: 'r3' });

    return { result, stub };
  }

  it('is `full` with no files, and clears every old row, without any JS or TS file', async () => {
    await writeFileAt(root, 'README.md', '# nothing to parse');

    const { result, stub } = await runOn(root);

    expect(result).toMatchObject({ status: 'full', filesIndexed: 0, reason: 'no_files' });
    expect(stub.getState()!.status).toBe('full');
    expect(stub.getState()!.lastIndexedSha).toBe('sha-empty');
    expect(stub.writes.cleared).toEqual(EVERY_KIND);
  });

  it('is `partial` when every such file is too large', async () => {
    await writeFileAt(root, 'src/huge.ts', `// ${'x'.repeat(400 * 1024)}\n`);

    const { result, stub } = await runOn(root);

    expect(result).toMatchObject({ status: 'partial', filesSkipped: 1 });
    expect(stub.writes.cleared).toEqual(EVERY_KIND);
  });

  it('is `failed`, saving and deleting nothing, when the clone folder is missing', async () => {
    const stub = makeRepoStub({
      basics: { id: 'r3', owner: 'acme', name: 'app', clonePath: join(root, 'gone') },
      initialState: createFullState(),
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => [],
    });
    const logger = { error: vi.fn() };

    const result = await runFullIndex(container, stub.repo, { repoId: 'r3' }, logger);

    expect(result).toMatchObject({ status: 'failed', reason: 'clone_unreadable' });
    expect(stub.getState()).toEqual(createFullState());
    expect(stub.writes.cleared).toEqual([]);
    // The original error of the listing is logged.
    expect(logger.error.mock.calls).toEqual([
      [{ err: expect.objectContaining({ code: 'ENOENT' }), repoId: 'r3' }, expect.any(String)],
    ]);
  });

  it('is `degraded`, saving and deleting nothing, when the current commit cannot be read', async () => {
    await writeFileAt(root, 'src/a.ts', 'export function go() {}\n');
    const stub = makeRepoStub({
      basics: { id: 'r3', owner: 'acme', name: 'app', clonePath: root },
      initialState: createFullState(),
    });
    const container = makeContainer({
      currentHead: async () => {
        throw new Error('git is gone');
      },
      diffNameOnly: async () => [],
    });

    const result = await runFullIndex(container, stub.repo, { repoId: 'r3' });

    expect(result).toMatchObject({ status: 'degraded', reason: 'git_head_failed' });
    expect(stub.getState()).toEqual(createFullState());
    expect(stub.writes.cleared).toEqual([]);
    expect(stub.symbols).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// runIncremental
// ---------------------------------------------------------------------------

describe('runIncremental', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'repo-intel-inc-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function makeInitialState(overrides?: Partial<IndexState>): IndexState {
    return {
      repoId: 'r1',
      status: 'partial',
      filesIndexed: 5,
      filesSkipped: 0,
      durationMs: 100,
      lastIndexedSha: 'sha-old',
      indexerVersion: INDEXER_VERSION,
      updatedAt: new Date(0),
      ...overrides,
    };
  }

  it('no state row → delegates to runFullIndex', async () => {
    await writeFileAt(root, 'src/a.ts', 'export const a = 1;');

    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: null,
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => [],
    });

    const result = await runIncremental(container, stub.repo, { repoId: 'r1' });
    // Full path on a clean tree → 'full' with the new sha persisted (T3).
    expect(result.status).toBe('full');
    expect(stub.getState()!.lastIndexedSha).toBe('sha-new');
  });

  it('indexer-version mismatch → delegates to runFullIndex', async () => {
    await writeFileAt(root, 'src/a.ts', 'export const a = 1;');

    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: makeInitialState({ indexerVersion: INDEXER_VERSION - 1 }),
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => [],
    });

    await runIncremental(container, stub.repo, { repoId: 'r1' });
    expect(stub.getState()!.indexerVersion).toBe(INDEXER_VERSION);
    expect(stub.getState()!.lastIndexedSha).toBe('sha-new');
  });

  it('sha unchanged → touches updated_at, no parse work', async () => {
    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: makeInitialState({ lastIndexedSha: 'sha-same' }),
    });
    const container = makeContainer({
      currentHead: async () => 'sha-same',
      diffNameOnly: async () => {
        throw new Error('should not be called');
      },
    });

    const result = await runIncremental(container, stub.repo, { repoId: 'r1' });
    expect(result.reason).toBe('sha_unchanged');
    expect(stub.symbols.length).toBe(0);
    expect(stub.references.length).toBe(0);
    // updatedAt bumped, but sha+files counters preserved.
    expect(stub.getState()!.lastIndexedSha).toBe('sha-same');
    expect(stub.getState()!.filesIndexed).toBe(5);
  });

  it('changed files outside SUPPORTED_EXT → only advances sha', async () => {
    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: makeInitialState(),
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => ['README.md', 'package.json'],
    });

    const result = await runIncremental(container, stub.repo, { repoId: 'r1' });
    expect(result.reason).toBe('no_supported_changes');
    expect(stub.symbols.length).toBe(0);
    expect(stub.getState()!.lastIndexedSha).toBe('sha-new');
  });

  it('reparses changed slice and bumps counters', async () => {
    await writeFileAt(
      root,
      'src/changed.ts',
      `export function fresh(x: number) { return x; }\n`,
    );

    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: makeInitialState(),
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => ['src/changed.ts'],
    });

    const result = await runIncremental(container, stub.repo, { repoId: 'r1' });
    expect(result.status).toBe('partial');
    expect(result.filesIndexed).toBe(1);
    const names = stub.symbols.map((s) => (s as { name: string }).name);
    expect(names).toContain('fresh');
    // counter is prior (5) + this slice's filesIndexed (1).
    expect(stub.getState()!.filesIndexed).toBe(6);
    expect(stub.getState()!.lastIndexedSha).toBe('sha-new');
  });

  it('large diff (> threshold) → delegates to runFullIndex', async () => {
    await writeFileAt(root, 'src/a.ts', 'export const a = 1;');

    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: makeInitialState(),
    });
    // 301 changed files — over the 300 threshold.
    const changed = Array.from({ length: 301 }, (_, i) => `src/big-${i}.ts`);
    const container = makeContainer({
      currentHead: async () => 'sha-huge',
      diffNameOnly: async () => changed,
    });

    const result = await runIncremental(container, stub.repo, { repoId: 'r1' });
    // Full reindex ran — it walked the real tmpdir (just src/a.ts) and persisted.
    expect(result.status).toBe('full');
    expect(stub.getState()!.lastIndexedSha).toBe('sha-huge');
    const names = stub.symbols.map((s) => (s as { name: string }).name);
    // The 'a' const declarator has no function-like value → not emitted by parseSymbols.
    // Still: we asserted full-index path by checking the new sha was persisted.
    expect(Array.isArray(names)).toBe(true);
  });

  it('diff failure → falls back to full index', async () => {
    await writeFileAt(root, 'src/a.ts', 'export function go() {}\n');

    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: makeInitialState(),
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => {
        throw new Error('shallow clone, base missing');
      },
    });

    const result = await runIncremental(container, stub.repo, { repoId: 'r1' });
    expect(result.status).toBe('full');
    expect(stub.getState()!.lastIndexedSha).toBe('sha-new');
  });
});

// ---------------------------------------------------------------------------
// An index that is incomplete says so, in full and incremental runs.
// ---------------------------------------------------------------------------

describe('an incomplete index is saved as partial', () => {
  const ROUTE_FILE = "export function register(app: any) {\n  app.get('/health', () => 'ok');\n}\n";
  /** `MAX_INDEXED_FILES` is 5,000. */
  const TOO_MANY_FILES = 5001;
  const RUNS = ['full', 'incremental'] as const;

  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'repo-intel-partial-'));
    await writeFileAt(root, 'src/routes.ts', ROUTE_FILE);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function makeStub() {
    return makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: createFullState(),
    });
  }

  function makeGitContainer(): Container {
    return makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => ['src/routes.ts'],
    });
  }

  function runIndex(kind: (typeof RUNS)[number], container: Container, repo: RepoIntelRepository) {
    const run = kind === 'full' ? runFullIndex : runIncremental;

    return run(container, repo, { repoId: 'r1' });
  }

  it.each(RUNS)('when the import graph fails (%s run)', async (kind) => {
    const stub = makeStub();
    const container = makeGitContainer();
    (container as unknown as { depgraph: unknown }).depgraph = {
      buildEdges: async () => {
        throw new Error("The import graph couldn't be built");
      },
    };

    const result = await runIndex(kind, container, stub.repo);

    expect(result.status).toBe('partial');
    expect(stub.getState()!.status).toBe('partial');
    expect(stub.getStats().graphFailed).toBe("The import graph couldn't be built");
  });

  it.each(RUNS)('when the repository has more files than the limit (%s run)', async (kind) => {
    await Promise.all(
      Array.from({ length: TOO_MANY_FILES - 1 }, (_, index) => {
        return writeFile(join(root, `src/empty-${index}.ts`), '');
      }),
    );
    const stub = makeStub();

    const result = await runIndex(kind, makeGitContainer(), stub.repo);

    expect(result.status).toBe('partial');
    expect(result.reason).toBe('repo_too_large');
    expect(stub.getStats().degradedReason).toBe('repo_too_large');
  });

  const FAILURES = [
    ['a database error', new Error('Failed query: UPDATE "references" SET decl_file')],
    [
      'a cancelled statement',
      new Error('Failed query: UPDATE "references" SET decl_file', { cause: { code: '57014' } }),
    ],
  ] as const;

  describe.each(FAILURES)('when resolving the references fails with %s', (_name, failure) => {
    it.each(RUNS)('saves the rest of the index (%s run)', async (kind) => {
      const stub = makeStub();
      stub.repo.resolveReferences = async () => {
        throw failure;
      };

      const result = await runIndex(kind, makeGitContainer(), stub.repo);

      expect(result.status).toBe('partial');
      expect(stub.getState()!.status).toBe('partial');
      expect(stub.getState()!.lastIndexedSha).toBe('sha-new');
      // Our own text: the database's error quotes the query.
      expect(stub.getStats().resolveFailed).toEqual(expect.any(String));
      expect(stub.getStats().resolveFailed).not.toContain('UPDATE');
      expect(stub.writes.fileRank.map((row) => row.filePath)).toEqual(['src/routes.ts']);
      expect(stub.writes.repoMaps).toBe(1);
      expect(stub.writes.facts).toEqual([
        { filePath: 'src/routes.ts', endpoints: ['GET /health'], crons: [] },
      ]);
    });
  });

});

// ---------------------------------------------------------------------------
// What an incremental run does with each kind of changed file.
// ---------------------------------------------------------------------------

describe('runIncremental: changed files', () => {
  /** A symbol, a call and an endpoint, so that each kind of row would show. */
  const SOURCE = "export function register(app: any) {\n  app.get('/health', () => ping());\n}\n";

  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'repo-intel-changed-'));
    await writeFileAt(root, 'src/kept.ts', 'export const kept = 1;\n');
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function runSlice(changed: string[]) {
    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: createFullState(),
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => changed,
    });
    const result = await runIncremental(container, stub.repo, { repoId: 'r1' });

    return { result, stub };
  }

  function expectNoRows(stub: ReturnType<typeof makeRepoStub>) {
    expect(stub.symbols).toEqual([]);
    expect(stub.references).toEqual([]);
    expect(stub.writes.facts).toEqual([]);
  }

  it.each<[string, string, () => Promise<unknown>]>([
    ['a deleted file, as the old path of a rename is', 'src/gone.ts', async () => {}],
    [
      'a symlink',
      'src/link.ts',
      async () => {
        await writeFileAt(root, 'src/target.md', SOURCE);
        await symlink('target.md', join(root, 'src/link.ts'));
      },
    ],
    ['a file in `vendor/`', 'vendor/lib.ts', () => writeFileAt(root, 'vendor/lib.ts', SOURCE)],
    ['a file in a nested `dist/`', 'pkg/dist/lib.ts', () => writeFileAt(root, 'pkg/dist/lib.ts', SOURCE)],
  ])('clears the rows of %s and stays `full`', async (_name, path, createFile) => {
    await createFile();

    const { result, stub } = await runSlice([path]);

    expect(result.status).toBe('full');
    expect(stub.getStats().parseDegraded).toEqual([]);
    expect(stub.writes.deletedFiles).toEqual([path]);
    expect(stub.writes.patchedFiles).toEqual([path]);
    expectNoRows(stub);
  });

  it('counts a file that grew over the size limit as skipped, and stays `full`', async () => {
    await writeFileAt(root, 'src/routes.ts', `${SOURCE}// ${'x'.repeat(400 * 1024)}\n`);

    const { result, stub } = await runSlice(['src/routes.ts']);

    expect(result).toMatchObject({ status: 'full', filesSkipped: 1 });
    expect(stub.writes.deletedFiles).toEqual(['src/routes.ts']);
    expectNoRows(stub);
  });

  it('indexes the new path of a rename, and a file only named like an excluded folder', async () => {
    await writeFileAt(root, 'src/dist.ts', SOURCE);

    const { result, stub } = await runSlice(['src/old.ts', 'src/dist.ts']);

    expect(result).toMatchObject({ status: 'full', filesIndexed: 1 });
    expect(stub.writes.deletedFiles).toEqual(['src/old.ts', 'src/dist.ts']);
    expect(stub.symbols.map((symbol) => (symbol as { path: string }).path)).toEqual(['src/dist.ts']);
    expect(stub.writes.facts).toEqual([{ filePath: 'src/dist.ts', endpoints: ['GET /health'], crons: [] }]);
  });

  it('ends `partial` without rows for a file behind a folder that links out of the clone', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'repo-intel-outside-'));
    onTestFinished(async () => {
      await rm(outside, { recursive: true, force: true });
    });
    await writeFileAt(outside, 'secret.ts', SOURCE);
    await symlink(outside, join(root, 'linked'));

    const { result, stub } = await runSlice(['linked/secret.ts']);

    expect(result.status).toBe('partial');
    expect(stub.getStats().parseDegraded).toEqual([expect.objectContaining({ file: 'linked/secret.ts' })]);
    expectNoRows(stub);
  });

  // Root reads a file whatever its mode says.
  it.skipIf(process.getuid?.() === 0)('ends `partial` for a file that cannot be read', async () => {
    await writeFileAt(root, 'src/locked.ts', SOURCE);
    await chmod(join(root, 'src/locked.ts'), 0o000);

    const { result, stub } = await runSlice(['src/locked.ts']);

    expect(result.status).toBe('partial');
    expect(stub.getStats().parseDegraded).toEqual([expect.objectContaining({ file: 'src/locked.ts' })]);
    expectNoRows(stub);
  });
});

// ---------------------------------------------------------------------------
// A failed step: what is still written, what is saved and what is logged.
// ---------------------------------------------------------------------------

describe('a failed step of a run', () => {
  const DATABASE_ERROR = 'Failed query: INSERT INTO "file_rank" /srv/clones/acme';

  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'repo-intel-failed-'));
    await writeFileAt(root, 'src/a.ts', 'export function go() {}\n');
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function run(kind: 'full' | 'incremental', breakStep: (stub: any, container: any) => void) {
    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState: createFullState(),
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => ['src/a.ts'],
    });
    breakStep(stub.repo, container);
    const logger = { error: vi.fn() };
    const runner = kind === 'full' ? runFullIndex : runIncremental;
    const result = await runner(container, stub.repo, { repoId: 'r1' }, logger);

    return { result, stub, logger };
  }

  it.each(['full', 'incremental'] as const)('logs a failed graph once and still saves the rest (%s run)', async (kind) => {
    const failure = new Error("The import graph couldn't be built");

    const { result, stub, logger } = await run(kind, (_repository, container) => {
      container.depgraph = {
        buildEdges: async () => {
          throw failure;
        },
      };
    });

    expect(result.status).toBe('partial');
    expect(stub.writes.fileRank.map((row) => row.filePath)).toEqual(['src/a.ts']);
    expect(stub.writes.repoMaps).toBe(1);
    // The old values don't hold without edges, so an incremental run clears them.
    expect(stub.writes.resolveOptions).toEqual([{ reset: kind === 'incremental' }]);
    expect(logger.error.mock.calls).toEqual([[{ err: failure, repoId: 'r1' }, expect.any(String)]]);
  });

  it.each(['full', 'incremental'] as const)('logs a failed resolution once (%s run)', async (kind) => {
    const failure = new Error(DATABASE_ERROR);

    const { logger } = await run(kind, (repository) => {
      repository.resolveReferences = async () => {
        throw failure;
      };
    });

    expect(logger.error.mock.calls).toEqual([[{ err: failure, repoId: 'r1' }, expect.any(String)]]);
  });

  it('ends an incremental run as `partial` when a later step fails, without SQL or paths', async () => {
    const failure = new Error(DATABASE_ERROR);

    const { result, stub, logger } = await run('incremental', (repository) => {
      repository.replaceFileRank = async () => {
        throw failure;
      };
    });

    expect(result.status).toBe('partial');
    expect(stub.getState()!.status).toBe('partial');
    expect(stub.getStats().refreshFailed).toEqual(expect.any(String));
    expect(stub.getStats().refreshFailed).not.toMatch(/INSERT|file_rank|\/srv/);
    expect(stub.getStats().graphFailed).toBeUndefined();
    expect(logger.error.mock.calls).toEqual([[{ err: failure, repoId: 'r1' }, expect.any(String)]]);
  });
});

// ---------------------------------------------------------------------------
// The index is marked `failed` before the first old row is deleted.
// ---------------------------------------------------------------------------

describe('a build that replaces the index', () => {
  const RUNS = ['full', 'incremental'] as const;

  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'repo-intel-mark-'));
    await writeFileAt(root, 'src/a.ts', 'export function go() {}\n');
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** A repository that notes, in order, each saved state and each delete. */
  function createSetup(initialState: IndexState = createFullState()) {
    const stub = makeRepoStub({
      basics: { id: 'r1', owner: 'acme', name: 'app', clonePath: root },
      initialState,
    });
    const steps: string[] = [];
    const repository = stub.repo as unknown as Record<string, (...args: any[]) => Promise<unknown>>;
    const noteStep = (method: string, describeStep: (...args: any[]) => string) => {
      const original = repository[method]!;
      repository[method] = async (...args: any[]) => {
        steps.push(describeStep(...args));

        return original(...args);
      };
    };
    noteStep('upsertIndexState', (saved) => {
      return `save ${saved.status} '${saved.lastIndexedSha}'`;
    });
    noteStep('deleteAllForRepo', () => {
      return 'delete';
    });
    noteStep('deleteForFiles', () => {
      return 'delete';
    });
    noteStep('advanceSha', () => {
      return 'advance';
    });
    const container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => ['src/a.ts'],
    });

    return { stub, steps, container };
  }

  function runIndex(kind: (typeof RUNS)[number], setup: ReturnType<typeof createSetup>) {
    const run = kind === 'full' ? runFullIndex : runIncremental;

    return run(setup.container, setup.stub.repo, { repoId: 'r1' });
  }

  it.each(RUNS)('saves the mark before the first delete and the result last (%s run)', async (kind) => {
    const setup = createSetup();

    await runIndex(kind, setup);

    expect(setup.steps).toEqual(["save failed ''", 'delete', "save full 'sha-new'"]);
  });

  it.each(RUNS)('leaves `failed` without a commit when inserting fails (%s run)', async (kind) => {
    const setup = createSetup();
    setup.stub.repo.insertSymbols = async () => {
      throw new Error('disk full');
    };

    await expect(runIndex(kind, setup)).rejects.toThrow('disk full');

    expect(setup.stub.getState()).toMatchObject({ status: 'failed', lastIndexedSha: '' });
  });

  it.each(RUNS)('deletes nothing when the mark cannot be saved (%s run)', async (kind) => {
    const setup = createSetup();
    setup.stub.repo.upsertIndexState = async () => {
      throw new Error('connection lost');
    };

    await expect(runIndex(kind, setup)).rejects.toThrow('connection lost');

    expect(setup.steps).not.toContain('delete');
    expect(setup.stub.getState()).toEqual(createFullState());
  });

  it('keeps `failed` when a repository without code files cannot save its result', async () => {
    await rm(join(root, 'src'), { recursive: true });
    const setup = createSetup();
    const save = setup.stub.repo.upsertIndexState.bind(setup.stub.repo);
    setup.stub.repo.upsertIndexState = async (values) => {
      if (values.status !== 'failed') {
        throw new Error('connection lost');
      }

      return save(values);
    };

    await expect(runIndex('full', setup)).rejects.toThrow('connection lost');

    expect(setup.steps).toContain('delete');
    expect(setup.stub.getState()).toMatchObject({ status: 'failed', lastIndexedSha: '' });
  });

  it.each<[string, Partial<IndexState>]>([
    ['marked `failed`', { status: 'failed' }],
    ['without a commit', { lastIndexedSha: '' }],
  ])('builds an index %s in full on an incremental run, and never only advances it', async (_name, damage) => {
    const setup = createSetup({ ...createFullState(), ...damage });
    // Nothing changed for git, which would otherwise only save the new commit.
    setup.container = makeContainer({
      currentHead: async () => 'sha-new',
      diffNameOnly: async () => [],
    });

    await runIndex('incremental', setup);

    expect(setup.steps).toEqual(["save failed ''", 'delete', "save full 'sha-new'"]);
    expect(setup.stub.symbols).toEqual([expect.objectContaining({ name: 'go' })]);
  });

  it('writes nothing and logs the error when an incremental run cannot list the clone', async () => {
    await rm(root, { recursive: true });
    const setup = createSetup();
    const logger = { error: vi.fn() };

    const result = await runIncremental(setup.container, setup.stub.repo, { repoId: 'r1' }, logger);

    expect(result).toMatchObject({ status: 'failed', reason: 'clone_unreadable' });
    expect(setup.steps).toEqual([]);
    expect(setup.stub.writes.cleared).toEqual([]);
    expect(logger.error.mock.calls).toEqual([
      [{ err: expect.objectContaining({ code: 'ENOENT' }), repoId: 'r1' }, expect.any(String)],
    ]);
  });
});
