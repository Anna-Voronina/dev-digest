import { describe, expect, it } from 'vitest';
import { runResultSchema, type RunResult } from '../src/api-schemas.js';
import { buildRunAnswer } from '../src/run-answer.js';
import { buildFinding, buildRun, RUN_ID } from './helpers/fixtures.js';

function createRun(findings: unknown[], summary: string | null = 'A summary.'): RunResult {
  return runResultSchema.parse(
    buildRun({ review: { verdict: 'comment', summary, score: 70, findings } }),
  );
}

/** `count` findings of one severity, on lines 1 to `count`. */
function buildFindings(severity: string, count: number) {
  return Array.from({ length: count }, (_, index) => {
    return buildFinding({ severity, title: `${severity}-${index + 1}`, start_line: index + 1, end_line: index + 1 });
  });
}

function listTitles(answer: { findings: { title: string }[] }) {
  return answer.findings.map((finding) => {
    return finding.title;
  });
}

describe('buildRunAnswer', () => {
  it('shows 50 of 60 findings, the most severe first, with a note that gives the total', () => {
    const run = createRun([...buildFindings('SUGGESTION', 30), ...buildFindings('CRITICAL', 30)]);

    const answer = buildRunAnswer(run, {});

    expect(answer.findings).toHaveLength(50);
    expect(listTitles(answer)[0]).toBe('CRITICAL-1');
    expect(listTitles(answer)[30]).toBe('SUGGESTION-1');
    expect(answer.counts).toEqual({ critical: 30, warning: 0, suggestion: 30 });
    expect(answer.note).toContain('1-50 of 60');
    expect(answer.note).toContain('offset 50');
  });

  it('shows 20 findings with details', () => {
    const answer = buildRunAnswer(createRun(buildFindings('WARNING', 21)), { includeDetails: true });

    expect(answer.findings).toHaveLength(20);
    expect(answer.note).toContain('of 21');
    expect(answer.note).toContain('offset 20');
  });

  it('has no note when every finding is shown', () => {
    const answer = buildRunAnswer(createRun(buildFindings('WARNING', 50)), {});

    expect(answer.findings).toHaveLength(50);
    expect(answer).not.toHaveProperty('note');
  });

  it('sorts by severity, then file, then line', () => {
    const run = createRun([
      buildFinding({ severity: 'WARNING', title: 'warning', file: 'a.ts', start_line: 1 }),
      buildFinding({ title: 'b-line-1', file: 'b.ts', start_line: 1 }),
      buildFinding({ title: 'a-line-9', file: 'a.ts', start_line: 9 }),
      buildFinding({ title: 'a-line-2', file: 'a.ts', start_line: 2 }),
    ]);

    expect(listTitles(buildRunAnswer(run, {}))).toEqual(['a-line-2', 'a-line-9', 'b-line-1', 'warning']);
  });

  it('leaves dismissed findings out of the list and the counts', () => {
    const run = createRun([
      buildFinding({ title: 'kept' }),
      buildFinding({ title: 'dismissed', dismissed_at: '2026-12-27T12:00:00.000Z' }),
    ]);

    const answer = buildRunAnswer(run, {});

    expect(listTitles(answer)).toEqual(['kept']);
    expect(answer.counts).toEqual({ critical: 1, warning: 0, suggestion: 0 });
  });

  it('writes one number when a finding starts and ends on the same line', () => {
    const run = createRun([buildFinding({ start_line: 12, end_line: 12 })]);

    expect(buildRunAnswer(run, {}).findings[0]!.lines).toBe('12');
  });

  it('cuts each long text after 800 whole characters and marks it, but not a text of exactly 800', () => {
    const exact = `${'x'.repeat(799)}😀`;
    const long = `${exact}tail`;
    const cut = `${exact}… [shortened]`;

    const longAnswer = buildRunAnswer(
      createRun([buildFinding({ title: long, rationale: long, suggestion: long })], long),
      { includeDetails: true },
    );
    const exactAnswer = buildRunAnswer(
      createRun([buildFinding({ title: exact, rationale: exact, suggestion: exact })], exact),
      { includeDetails: true },
    );

    expect(longAnswer.findings[0]).toMatchObject({ title: cut, explanation: cut, suggestion: cut });
    expect(longAnswer.summary).toBe(cut);
    expect(exactAnswer.findings[0]).toMatchObject({ title: exact, explanation: exact, suggestion: exact });
    expect(exactAnswer.summary).toBe(exact);
  });

  it('applies offset after the filter and the sort', () => {
    const run = createRun([...buildFindings('SUGGESTION', 5), ...buildFindings('CRITICAL', 55)]);

    const answer = buildRunAnswer(run, { minSeverity: 'CRITICAL', offset: 50 });

    expect(listTitles(answer)).toEqual(['CRITICAL-51', 'CRITICAL-52', 'CRITICAL-53', 'CRITICAL-54', 'CRITICAL-55']);
    expect(answer.note).toBe('Showing findings 51-55. Total with this min_severity: 55.');
    expect(answer.counts).toEqual({ critical: 55, warning: 0, suggestion: 5 });
  });

  it('keeps min_severity in the hint for the next findings', () => {
    const answer = buildRunAnswer(createRun(buildFindings('CRITICAL', 51)), { minSeverity: 'CRITICAL' });

    expect(answer.note).toContain('offset 50');
    expect(answer.note).toContain('min_severity');
  });

  it.each([
    { name: 'past the end', findings: buildFindings('WARNING', 3), offset: 3, total: 'Total: 3.' },
    { name: 'above 0 without findings', findings: [], offset: 1, total: 'Total: 0.' },
  ])('gives no findings and the total for an offset $name', ({ findings, offset, total }) => {
    const answer = buildRunAnswer(createRun(findings), { offset });

    expect(answer.findings).toEqual([]);
    expect(answer.note).toContain(total);
  });

  it('names the filter in the total for an offset past the end, which `counts` can exceed', () => {
    const run = createRun([...buildFindings('SUGGESTION', 2), ...buildFindings('CRITICAL', 1)]);

    const answer = buildRunAnswer(run, { minSeverity: 'CRITICAL', offset: 1 });

    expect(answer.note).toBe('No findings at offset 1. Total with this min_severity: 1.');
    expect(answer.counts).toEqual({ critical: 1, warning: 0, suggestion: 2 });
  });

  it.each(['failed', 'cancelled'])('throws with the run id for a %s run', (status) => {
    const run = runResultSchema.parse(buildRun({ status, review: null }));

    expect(() => {
      return buildRunAnswer(run, {});
    }).toThrow(RUN_ID);
  });
});
