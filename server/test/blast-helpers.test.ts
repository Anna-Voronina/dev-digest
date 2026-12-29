/** The pure rules of the `blast` module: the map's shape and order, and the choice of prior PRs. */
import { describe, it, expect } from 'vitest';
import { BlastRadius, BlastRadiusResponse, type PullTouchingFiles } from '@devdigest/shared';
import {
  buildBlastRadius,
  buildPriorPulls,
  selectHistoryPaths,
  describeHistoryFailure,
} from '../src/modules/blast/helpers.js';
import type { IndexBlast } from '../src/modules/blast/types.js';

type CallerRow = IndexBlast['callers'][number];

function createCaller(viaSymbol: string, file: string, overrides: Partial<CallerRow> = {}): CallerRow {
  return { file, symbol: `use-${viaSymbol}`, viaSymbol, viaFile: 'src/a.ts', line: 1, rank: 1, isTest: false, ...overrides };
}

function createSymbol(name: string, callerCount: number, file = 'src/a.ts') {
  return { file, name, kind: 'function', callerCount };
}

function createBlast(overrides: Partial<IndexBlast> = {}): IndexBlast {
  return {
    changedSymbols: [],
    callers: [],
    factsByFile: {},
    indexStatus: 'full',
    indexedSha: 'abc123',
    notIndexedFiles: [],
    degraded: false,
    ...overrides,
  };
}

const COUNTS = { filesCount: 2, filesSaved: 2 };

describe('buildBlastRadius', () => {
  const blast = createBlast({
    changedSymbols: [
      createSymbol('unused', 0),
      createSymbol('low', 1),
      createSymbol('busy', 40),
      createSymbol('alpha', 1),
      createSymbol('top', 1),
      createSymbol('beta', 1),
    ],
    callers: [
      createCaller('low', 'src/low.ts', { rank: 1 }),
      createCaller('busy', 'src/one.ts', { rank: 5, line: 10 }),
      createCaller('busy', 'src/two.ts', { rank: 2, line: 20, isTest: true }),
      createCaller('beta', 'src/beta.ts', { rank: 5 }),
      createCaller('alpha', 'src/alpha.ts', { rank: 5 }),
      createCaller('top', 'src/one.ts', { rank: 9 }),
    ],
    factsByFile: {
      'src/one.ts': { endpoints: ['GET /shared', 'GET /one'], crons: ['0 3 * * *'] },
      'src/two.ts': { endpoints: ['GET /shared'], crons: ['0 3 * * *'] },
      'src/low.ts': { endpoints: ['GET /low'], crons: [] },
    },
  });

  it('orders symbols by their most important caller, then callers, then name', () => {
    const map = buildBlastRadius(blast, COUNTS);

    expect(map.downstream.map((impact) => impact.symbol)).toEqual(['top', 'busy', 'alpha', 'beta', 'low']);
    // A symbol without callers is only in the list of changed symbols.
    expect(map.changed_symbols.map((symbol) => symbol.name)).toContain('unused');
  });

  it('groups callers with their facts, without repeats, and counts them', () => {
    const map = buildBlastRadius(blast, COUNTS);
    const busy = map.downstream.find((impact) => impact.symbol === 'busy')!;

    expect(busy.caller_count).toBe(40);
    expect(busy.callers).toEqual([
      {
        name: 'use-busy',
        file: 'src/one.ts',
        line: 10,
        is_test: false,
        endpoints: ['GET /shared', 'GET /one'],
        crons: ['0 3 * * *'],
      },
      { name: 'use-busy', file: 'src/two.ts', line: 20, is_test: true, endpoints: ['GET /shared'], crons: ['0 3 * * *'] },
    ]);
    expect(busy.endpoints_affected).toEqual(['GET /shared', 'GET /one']);
    expect(busy.crons_affected).toEqual(['0 3 * * *']);
    // 40 counts the callers over the limit too, and each endpoint and cron job counts once.
    expect(map.totals).toEqual({ symbols: 6, callers: 44, endpoints: 3, crons: 1 });
  });

  it('keeps two changed files with a symbol of the same name apart', () => {
    const map = buildBlastRadius(
      createBlast({
        changedSymbols: [createSymbol('format', 1, 'src/a.ts'), createSymbol('format', 1, 'src/b.ts')],
        callers: [
          createCaller('format', 'src/use-a.ts', { viaFile: 'src/a.ts' }),
          createCaller('format', 'src/use-b.ts', { viaFile: 'src/b.ts' }),
        ],
      }),
      COUNTS,
    );

    expect(map.downstream.map((impact) => [impact.file, impact.callers.map((caller) => caller.file)])).toEqual([
      ['src/a.ts', ['src/use-a.ts']],
      ['src/b.ts', ['src/use-b.ts']],
    ]);
  });

  it('passes the shared contracts and says how much of the PR it covers', () => {
    const map = buildBlastRadius(
      { ...blast, degraded: true, reason: 'index_partial', notIndexedFiles: ['src/new.ts'] },
      { filesCount: 7, filesSaved: 3 },
    );

    expect(BlastRadius.safeParse(map).success).toBe(true);
    expect(BlastRadiusResponse.parse(map)).toEqual(map);
    expect(map.degraded).toBe(true);
    expect(map.reason).toBe('index_partial');
    expect(map.indexed_sha).toBe('abc123');
    expect(map.coverage).toEqual({ files_total: 7, files_saved: 3, files_not_indexed: 1 });
  });
});

describe('selectHistoryPaths', () => {
  it('takes the 20 files with the most changed lines, then by path', () => {
    const files = Array.from({ length: 22 }, (_, index) => {
      return { path: `src/file-${String(index).padStart(2, '0')}.ts`, additions: index, deletions: 0 };
    });
    // Deleted lines count too: this is the largest file.
    files[0] = { path: 'src/file-00.ts', additions: 0, deletions: 100 };
    // As large as file-02, and before it by path.
    files[1] = { path: 'src/file-01.ts', additions: 2, deletions: 0 };

    const paths = selectHistoryPaths(files);

    expect(paths).toHaveLength(20);
    expect(paths[0]).toBe('src/file-00.ts');
    expect(paths[1]).toBe('src/file-21.ts');
    expect(paths.at(-1)).toBe('src/file-03.ts');
    expect(paths).not.toContain('src/file-01.ts');
    expect(paths).not.toContain('src/file-02.ts');
  });
});

describe('buildPriorPulls', () => {
  /** PR `number` was merged on day `number` of January. */
  function createPull(number: number): PullTouchingFiles {
    return {
      number,
      title: `PR ${number}`,
      author: 'ann',
      merged_at: `2026-01-${String(number).padStart(2, '0')}T10:00:00Z`,
      paths: [`src/${number}.ts`],
    };
  }

  const pulls = Array.from({ length: 15 }, (_, index) => createPull(index + 1));

  it('lists the 10 newest, without the current PR', () => {
    const history = buildPriorPulls({ currentMergedAt: null, pulls }, 14);

    expect(history.map((item) => item.pr_number)).toEqual([15, 13, 12, 11, 10, 9, 8, 7, 6, 5]);
    expect(history[0]).toEqual({
      pr_number: 15,
      title: 'PR 15',
      author: 'ann',
      merged_at: '2026-01-15T10:00:00Z',
      files_overlap: ['src/15.ts'],
      notes: '',
    });
  });

  it('for a merged PR, lists only those merged before it', () => {
    const sameMoment = { ...createPull(5), number: 99 };

    const history = buildPriorPulls({ currentMergedAt: '2026-01-05T10:00:00Z', pulls: [...pulls, sameMoment] }, 5);

    expect(history.map((item) => item.pr_number)).toEqual([4, 3, 2, 1]);
  });
});

describe('describeHistoryFailure', () => {
  it('cuts the message of each schema issue to 500 characters', () => {
    const issues = [{ path: ['repository'], code: 'custom', message: 'x'.repeat(900) }];
    const failure = new Error('GitHub returned an unknown answer', { cause: { name: 'ZodError', issues } });

    const described = describeHistoryFailure(failure) as { cause: { schemaIssues: { message: string }[] } };

    expect(described.cause.schemaIssues[0]!.message).toHaveLength(500);
  });
});
