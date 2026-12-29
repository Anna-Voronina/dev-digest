import { describe, expect, it } from 'vitest';
import { blastRadiusSchema } from '../src/api-schemas.js';
import { buildBlastAnswer } from '../src/blast-answer.js';
import { buildBlast, buildBlastSymbol } from './helpers/fixtures.js';

function answerFor(overrides: Record<string, unknown> = {}) {
  const blast = blastRadiusSchema.parse(buildBlast(overrides));

  return buildBlastAnswer({ repoName: 'acme/web', prNumber: 42, blast });
}

const COMPLETE = { files_total: 2, files_saved: 2, files_not_indexed: 0 };

/** The three ways a map can be incomplete, each on its own. */
const INCOMPLETE: [string, Record<string, unknown>][] = [
  ['a degraded index', { degraded: true, reason: 'index_partial' }],
  ['a file that is not in the index', { coverage: { ...COMPLETE, files_not_indexed: 1 } }],
  ['unsaved PR files', { coverage: { ...COMPLETE, files_total: 5 } }],
];

const SYMBOLS_WITHOUT_CALLERS = { downstream: [], totals: { symbols: 1, callers: 0, endpoints: 0, crons: 0 } };
const NO_SYMBOLS = {
  changed_symbols: [],
  downstream: [],
  totals: { symbols: 0, callers: 0, endpoints: 0, crons: 0 },
};

function createSymbols(count: number) {
  return Array.from({ length: count }, (_, index) => {
    return { name: `symbol${index}`, file: 'src/many.ts', kind: 'function' };
  });
}

describe('buildBlastAnswer', () => {
  it('has no notes for a complete map', () => {
    expect(answerFor()).not.toHaveProperty('notes');
  });

  it.each([
    ['flag_off', 'Indexing is switched off'],
    ['index_failed', 'last indexing of this repository failed'],
    ['index_partial', 'index is incomplete or out of date'],
    ['repo_too_large', 'too large to index in full'],
    ['no_data', 'no usable index'],
  ])('says why the index is incomplete: %s', (reason, text) => {
    const answer = answerFor({ degraded: true, reason });

    expect(answer.notes).toEqual([expect.stringContaining(text)]);
  });

  it('gives an empty answer without a commit for a failed index, and says why', () => {
    const answer = answerFor({ ...NO_SYMBOLS, degraded: true, reason: 'index_failed', indexed_sha: null });

    expect(answer).toMatchObject({
      indexed_commit: null,
      totals: NO_SYMBOLS.totals,
      symbols: [],
      symbols_without_callers: [],
    });
    expect(answer.notes).toEqual([
      expect.stringContaining('last indexing of this repository failed, so there is no map'),
      'No indexed symbols were found in the changed files, but the map is incomplete, so some may be missing.',
    ]);
  });

  it.each([
    [{ ...COMPLETE, files_not_indexed: 1 }, "1 changed code file isn't in the index."],
    [{ ...COMPLETE, files_not_indexed: 3 }, "3 changed code files aren't in the index."],
    [{ ...COMPLETE, files_total: 5 }, 'The map covers 2 of 5 changed files.'],
  ])('says how much of the PR the map covers: %j', (coverage, note) => {
    expect(answerFor({ coverage }).notes).toEqual([note]);
  });

  it('states certain notes for empty lists of a complete map', () => {
    expect(answerFor(SYMBOLS_WITHOUT_CALLERS).notes).toEqual(['No callers of the changed symbols were found.']);
    expect(answerFor(NO_SYMBOLS).notes).toEqual(['No indexed symbols were found in the changed files.']);
  });

  it.each(INCOMPLETE)('says that some may be missing from empty lists with %s', (_name, overrides) => {
    expect(answerFor({ ...SYMBOLS_WITHOUT_CALLERS, ...overrides }).notes).toContain(
      'No callers were found, but the map is incomplete, so there may be some.',
    );
    expect(answerFor({ ...NO_SYMBOLS, ...overrides }).notes).toContain(
      'No indexed symbols were found in the changed files, but the map is incomplete, so some may be missing.',
    );
  });

  it.each(INCOMPLETE)('says that uncalled symbols may have callers with %s', (_name, overrides) => {
    const withUncalled = {
      changed_symbols: [...buildBlast().changed_symbols, { name: 'unused', file: 'src/sum.ts', kind: 'function' }],
    };
    const note = 'The map is incomplete, so callers of the symbols in symbols_without_callers may be missing.';

    expect(answerFor({ ...withUncalled, ...overrides }).notes).toContain(note);
    expect(answerFor(withUncalled)).not.toHaveProperty('notes');
    expect(answerFor(overrides).notes).not.toContain(note);
  });

  it('says that a PR without saved files has nothing to map', () => {
    const answer = answerFor({ ...NO_SYMBOLS, coverage: { ...COMPLETE, files_saved: 0, files_total: 0 } });

    expect(answer.notes).toEqual([
      'DevDigest saved no changed files of this pull request, so there is nothing to map.',
    ]);
  });

  it('lists each symbol without callers once, with its file', () => {
    const answer = answerFor({
      changed_symbols: [
        { name: 'sum', file: 'src/sum.ts', kind: 'function' },
        // A namesake of the symbol that has a caller.
        { name: 'sum', file: 'src/other.ts', kind: 'function' },
        { name: 'go', file: 'src/a.ts', kind: 'function' },
        { name: 'go', file: 'src/b.ts', kind: 'function' },
        { name: 'go', file: 'src/b.ts', kind: 'method' },
      ],
    });

    expect(answer.symbols_without_callers).toEqual([
      { symbol: 'sum', file: 'src/other.ts' },
      { symbol: 'go', file: 'src/a.ts' },
      { symbol: 'go', file: 'src/b.ts' },
    ]);
  });

  it('lists the 30 highest-ranked symbols and counts hidden callers only for those', () => {
    const downstream = Array.from({ length: 31 }, (_, index) => {
      // The first and the last symbol have callers above DevDigest's limit.
      const hidden = index === 0 ? 4 : index === 30 ? 100 : 0;

      return buildBlastSymbol({ symbol: `symbol${index}`, caller_count: 1 + hidden });
    });
    const totals = { symbols: 31, callers: 135, endpoints: 1, crons: 0 };

    const answer = answerFor({ downstream, totals, changed_symbols: [] });

    expect(answer.symbols.map((symbol) => symbol.symbol)).toEqual(
      downstream.slice(0, 30).map((impact) => impact.symbol),
    );
    expect(answer.totals).toEqual(totals);
    expect(answer.notes).toEqual([
      'Only the 30 highest-ranked of 31 symbols with callers are listed. The totals cover all of them.',
      expect.stringContaining('Callers left out of the listed symbols: 4.'),
    ]);
  });

  it('lists at most 100 symbols without callers', () => {
    const answer = answerFor({
      ...SYMBOLS_WITHOUT_CALLERS,
      changed_symbols: createSymbols(101),
      totals: { symbols: 101, callers: 0, endpoints: 0, crons: 0 },
    });

    expect(answer.symbols_without_callers).toHaveLength(100);
    expect(answer.notes).toContain('Only 100 of 101 symbols without callers are listed.');
  });

  it('keeps every name, path and endpoint out of the notes', () => {
    const marked = buildBlastSymbol({
      symbol: 'INJECTED-symbol',
      file: 'INJECTED/file.ts',
      caller_count: 9,
      callers: [{ name: 'INJECTED-caller', file: 'INJECTED/caller.ts', line: 1, is_test: false }],
      endpoints_affected: ['GET /INJECTED'],
      crons_affected: ['INJECTED cron'],
    });
    const blast = blastRadiusSchema.parse(
      buildBlast({
        changed_symbols: [{ name: 'INJECTED-uncalled', file: 'INJECTED/uncalled.ts', kind: 'function' }],
        downstream: [marked],
        degraded: true,
        reason: 'index_partial',
        coverage: { files_total: 9, files_saved: 3, files_not_indexed: 2 },
      }),
    );

    const answer = buildBlastAnswer({ repoName: 'acme/INJECTED-repo', prNumber: 42, blast });

    expect(answer.notes!.length).toBeGreaterThan(3);
    expect(answer.notes!.join(' ')).not.toContain('INJECTED');
    expect(answer.symbols[0]!.symbol).toBe('INJECTED-symbol');
  });
});
