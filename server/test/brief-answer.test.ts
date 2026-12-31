/**
 * The checks of the model's answer for a PR brief: unknown files and lines, the limits
 * of the lists and texts, and answers with the wrong form.
 */
import { describe, it, expect } from 'vitest';
import { checkAnswer, type AnswerSources } from '../src/modules/brief/answer/helpers.js';
import type { BriefAnswer } from '../src/modules/brief/types.js';

type Risk = BriefAnswer['risks'][number];
type Item = BriefAnswer['review_focus'][number];

const SOURCES: AnswerSources = {
  prFiles: [
    // The shown diff has the lines 10 to 12, 20 and 22.
    { path: 'src/a.ts', newLines: [10, 11, 12, 20, 22] },
    { path: 'logo.png', newLines: [] },
    { path: 'src/deleted.ts', newLines: [] },
  ],
  callerLines: [
    { path: 'src/map.ts', lines: [5, 40] },
    { path: 'src/a.ts', lines: [500] },
  ],
};

function createRisk(overrides: Partial<Risk> = {}): Risk {
  return { kind: 'security', title: 'Title', explanation: 'Explanation', severity: 'low', file_refs: ['src/a.ts'], ...overrides };
}

function createItem(overrides: Partial<Item> = {}): Item {
  return { file: 'src/a.ts', line: 10, reason: 'Reason', ...overrides };
}

function check(answer: Partial<BriefAnswer>, sources: AnswerSources = SOURCES) {
  return checkAnswer({ summary: 'Summary', risks: [], review_focus: [], ...answer }, sources);
}

describe('checkAnswer: files', () => {
  it('removes unknown files of a risk, and a risk without a file that is left (AC-37)', () => {
    const checked = check({
      risks: [
        createRisk({ title: 'Mixed', file_refs: ['src/invented.ts', ' src/a.ts ', 'src/map.ts', 'src/a.ts'] }),
        createRisk({ title: 'Invented', file_refs: ['src/invented.ts', 'SRC/A.TS'] }),
        createRisk({ title: 'None', file_refs: [] }),
      ],
    })!;

    expect(checked.risks.map((risk) => [risk.title, risk.file_refs])).toEqual([['Mixed', ['src/a.ts', 'src/map.ts']]]);
    expect(checked).toMatchObject({ risksNamed: 3, removedRisks: 2, mapFiles: ['src/map.ts'] });
  });

  it('removes an item whose file is unknown, or has no line to show, such as a binary or deleted file (AC-38, AC-40)', () => {
    const checked = check({
      review_focus: [
        createItem({ file: 'src/invented.ts' }),
        createItem({ file: 'logo.png', line: 1 }),
        createItem({ file: 'src/deleted.ts', line: 1 }),
        createItem({ reason: 'Kept' }),
      ],
    })!;

    expect(checked.review_focus).toEqual([{ file: 'src/a.ts', line: 10, reason: 'Kept' }]);
    expect(checked).toMatchObject({ reviewFocusNamed: 4, removedFocusItems: 3 });
  });

  it.each([
    { name: 'before the first hunk', file: 'src/a.ts', line: 1, expected: 10 },
    { name: 'between two hunks', file: 'src/a.ts', line: 17, expected: 20 },
    { name: 'after the last hunk', file: 'src/a.ts', line: 900, expected: 22 },
    { name: 'equally close to two lines, where the lower wins', file: 'src/a.ts', line: 21, expected: 20 },
    { name: 'in a file of the map, to its closest caller line', file: 'src/map.ts', line: 30, expected: 40 },
    { name: 'in a file of the PR and the map, to a line of the diff', file: 'src/a.ts', line: 500, expected: 22 },
    { name: 'already in the diff', file: 'src/a.ts', line: 11, expected: 11 },
  ])('moves a line $name (AC-39)', ({ file, line, expected }) => {
    const checked = check({ review_focus: [createItem({ file, line })] })!;

    expect(checked.review_focus).toEqual([{ file, line: expected, reason: 'Reason' }]);
    expect(checked.correctedLines).toBe(line === expected ? 0 : 1);
  });

  it('keeps both items that have the same line after a correction', () => {
    const checked = check({ review_focus: [createItem({ line: 1, reason: 'First' }), createItem({ line: 2, reason: 'Second' })] })!;

    expect(checked.review_focus).toEqual([
      { file: 'src/a.ts', line: 10, reason: 'First' },
      { file: 'src/a.ts', line: 10, reason: 'Second' },
    ]);
  });
});

describe('checkAnswer: order, limits and form', () => {
  it('sorts risks by severity and keeps 5 risks and 7 items after the removals (AC-36)', () => {
    const severities = ['low', 'high', 'medium', 'high', 'low', 'high', 'medium'] as const;
    const risks = severities.map((severity, index) => {
      return createRisk({ title: `risk-${index}`, severity });
    });
    // A removed risk and item among the first ones don't take a place.
    risks.splice(1, 0, createRisk({ title: 'removed', severity: 'high', file_refs: ['x'] }));
    const items = Array.from({ length: 9 }, (_, index) => {
      return createItem({ reason: `item-${index}` });
    });
    items.splice(1, 0, createItem({ file: 'x', reason: 'removed' }));

    const checked = check({ risks, review_focus: items })!;

    expect(checked.risks.map((risk) => risk.title)).toEqual(['risk-1', 'risk-3', 'risk-5', 'risk-2', 'risk-6']);
    expect(checked.review_focus.map((item) => item.reason)).toEqual(
      Array.from({ length: 7 }, (_, index) => `item-${index}`),
    );
    expect(checked).toMatchObject({ risksNamed: 8, removedRisks: 1, reviewFocusNamed: 10, removedFocusItems: 1 });
  });

  it('keeps the known kinds and turns any other into "other" (AC-12)', () => {
    const kinds = ['security', 'db_migration', 'breaking_api', 'perf', 'deps', 'concurrency'];

    const first = check({ risks: kinds.slice(0, 5).map((kind) => createRisk({ kind })) })!;
    const second = check({ risks: [createRisk({ kind: kinds[5]! }), createRisk({ kind: 'other' })] })!;

    expect(first.risks.map((risk) => risk.kind)).toEqual(kinds.slice(0, 5));
    expect(second.risks.map((risk) => risk.kind)).toEqual(['other', 'other']);
  });

  it('counts what the model named when nothing is left (AC-17)', () => {
    const checked = check({
      risks: [createRisk({ file_refs: ['x'] }), createRisk({ file_refs: ['y'] }), createRisk({ file_refs: ['z'] })],
      review_focus: [createItem({ file: 'x' })],
    })!;

    expect(checked).toMatchObject({ risks: [], review_focus: [], risksNamed: 3, reviewFocusNamed: 1 });
  });

  it('accepts two empty lists (AC-35)', () => {
    expect(check({})).toMatchObject({ summary: 'Summary', risks: [], review_focus: [] });
  });

  it.each<{ name: string; answer: Partial<BriefAnswer> }>([
    { name: 'summary', answer: { summary: '  \n ' } },
    { name: 'title of a risk', answer: { risks: [createRisk({ title: ' ' })] } },
    { name: 'explanation of a risk', answer: { risks: [createRisk({ explanation: '' })] } },
    { name: 'reason of an item', answer: { review_focus: [createItem({ reason: '\t' })] } },
  ])('refuses an answer with a blank $name (AC-35)', ({ answer }) => {
    expect(check(answer)).toBeNull();
  });

  const TEXTS = [
    { name: 'summary', limit: 500, read: (text: string) => check({ summary: text })!.summary },
    { name: 'title', limit: 80, read: (text: string) => check({ risks: [createRisk({ title: text })] })!.risks[0]!.title },
    {
      name: 'explanation',
      limit: 400,
      read: (text: string) => check({ risks: [createRisk({ explanation: text })] })!.risks[0]!.explanation,
    },
    {
      name: 'reason',
      limit: 160,
      read: (text: string) => check({ review_focus: [createItem({ reason: text })] })!.review_focus[0]!.reason,
    },
  ];

  it.each(TEXTS)('cuts the $name over $limit characters after a whole word (AC-57)', ({ limit, read }) => {
    const atLimit = `${'a'.repeat(limit - 10)} ${'b'.repeat(9)}`;
    const overLimit = `${atLimit}b`;

    expect(read(atLimit)).toBe(atLimit);
    expect(read(overLimit)).toBe(`${'a'.repeat(limit - 10)}…`);
  });

  it.each(TEXTS)('cuts inside a word of the $name that begins in the first half of $limit (AC-57)', ({ limit, read }) => {
    const result = read(`see ${'p'.repeat(limit)}`);

    expect(result).toBe(`see ${'p'.repeat(limit - 5)}…`);
  });

  it.each(TEXTS)('leaves no half emoji at the cut of the $name (AC-57)', ({ limit, read }) => {
    const result = read(`${'a'.repeat(limit - 2)}😀😀😀`);

    expect(result.endsWith('…')).toBe(true);
    // Characters, so an emoji counts as one.
    expect(Array.from(result).length).toBeLessThanOrEqual(limit);
    expect(result).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
