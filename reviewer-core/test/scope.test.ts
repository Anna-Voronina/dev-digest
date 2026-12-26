/**
 * filterByScope — the model only labels; code decides what is hidden. Critical,
 * security and leaked-secret findings stay, repeats of them are removed only
 * when everything matches.
 */
import { describe, it, expect } from 'vitest';
import { FindingCategory, FindingKind, Severity, type ScopedFinding } from '@devdigest/shared';
import { filterByScope } from '../src/index.js';

function createFinding(overrides: Partial<ScopedFinding> = {}): ScopedFinding {
  return {
    id: 'f',
    severity: 'WARNING',
    category: 'bug',
    title: 'Missing null check',
    file: 'src/a.ts',
    start_line: 10,
    end_line: 12,
    rationale: 'why',
    confidence: 0.5,
    scope: 'out_of_scope',
    ...overrides,
  };
}

function listIds(findings: ScopedFinding[]): string[] {
  return findings.map((finding) => {
    return finding.id;
  });
}

describe('filterByScope — what is hidden', () => {
  const labels = ['in_scope', 'out_of_scope', 'unclear', null, undefined] as const;
  const kinds = [undefined, null, ...FindingKind.options];
  const combinations = labels.flatMap((scope) => {
    return Severity.options.flatMap((severity) => {
      return FindingCategory.options.flatMap((category) => {
        return kinds.map((kind) => {
          return { scope, severity, category, kind };
        });
      });
    });
  });

  it('hides only an out-of-scope finding that is not critical, a bug warning, security or a leaked secret', () => {
    const wrong = combinations.filter((combination) => {
      const isProtected =
        combination.severity === 'CRITICAL' ||
        (combination.category === 'bug' && combination.severity === 'WARNING') ||
        combination.category === 'security' ||
        combination.kind === 'secret_leak' ||
        combination.kind === 'lethal_trifecta';
      const shouldHide = combination.scope === 'out_of_scope' && !isProtected;
      const result = filterByScope([createFinding(combination)]);

      return (
        result.hidden.length !== (shouldHide ? 1 : 0) ||
        result.kept.length !== (shouldHide ? 0 : 1) ||
        result.duplicates.length !== 0
      );
    });

    expect(combinations.length).toBeGreaterThan(500);
    expect(wrong).toEqual([]);
  });

  it('keeps the original order of the visible findings', () => {
    const result = filterByScope([
      createFinding({ id: 'in', scope: 'in_scope' }),
      createFinding({ id: 'hidden-1', severity: 'SUGGESTION' }),
      createFinding({ id: 'critical', severity: 'CRITICAL' }),
      createFinding({ id: 'unlabelled', scope: undefined }),
      createFinding({ id: 'hidden-2', category: 'perf' }),
      createFinding({ id: 'unclear', scope: 'unclear' }),
    ]);

    expect(listIds(result.kept)).toEqual(['in', 'critical', 'unlabelled', 'unclear']);
    expect(listIds(result.hidden)).toEqual(['hidden-1', 'hidden-2']);
  });
});

describe('filterByScope — out-of-scope bugs', () => {
  it('keeps a bug warning with its label and hides a bug suggestion and a perf warning', () => {
    const result = filterByScope([
      createFinding({ id: 'bug-warning' }),
      createFinding({ id: 'bug-suggestion', severity: 'SUGGESTION' }),
      createFinding({ id: 'perf-warning', category: 'perf' }),
    ]);

    expect(listIds(result.kept)).toEqual(['bug-warning']);
    expect(result.kept[0]!.scope).toBe('out_of_scope');
    expect(listIds(result.hidden)).toEqual(['bug-suggestion', 'perf-warning']);
  });

  it('keeps one of two exact repeats of a bug warning', () => {
    const result = filterByScope([createFinding({ id: 'first' }), createFinding({ id: 'second' })]);

    expect(listIds(result.kept)).toEqual(['first']);
    expect(listIds(result.duplicates)).toEqual(['second']);
    expect(result.hidden).toEqual([]);
  });
});

describe('filterByScope — duplicates among kept out-of-scope findings', () => {
  const base = createFinding({ id: 'first', category: 'security', title: 'SQL injection' });

  it('treats a finding as a repeat when only case and spaces of the title differ', () => {
    const result = filterByScope([base, { ...base, id: 'second', title: '  sql   INJECTION ' }]);

    expect(listIds(result.kept)).toEqual(['first']);
    expect(listIds(result.duplicates)).toEqual(['second']);
  });

  it.each(['finding', null, undefined] as const)('counts the kind %s as "finding"', (kind) => {
    const result = filterByScope([
      { ...base, kind: 'finding' },
      { ...base, id: 'second', kind },
    ]);

    expect(listIds(result.duplicates)).toEqual(['second']);
  });

  it.each<[string, Partial<ScopedFinding>]>([
    ['file', { file: 'src/b.ts' }],
    ['category', { category: 'bug', severity: 'CRITICAL' }],
    ['kind', { kind: 'secret_leak' }],
    ['first line', { start_line: 11 }],
    ['last line', { end_line: 13 }],
    ['title', { title: 'Command injection' }],
  ])('keeps both when the %s differs', (_difference, change) => {
    const result = filterByScope([base, { ...base, id: 'second', ...change }]);

    expect(listIds(result.kept)).toEqual(['first', 'second']);
    expect(result.duplicates).toEqual([]);
  });

  it.each<[string, Partial<ScopedFinding>, Partial<ScopedFinding>, string]>([
    ['the most severe', { severity: 'WARNING', confidence: 0.9 }, { severity: 'CRITICAL', confidence: 0.1 }, 'second'],
    ['then the most confident', { confidence: 0.2 }, { confidence: 0.8 }, 'second'],
    ['then the first', {}, {}, 'first'],
  ])('keeps %s', (_rule, firstChange, secondChange, survivor) => {
    const result = filterByScope([
      { ...base, ...firstChange },
      { ...base, id: 'second', ...secondChange },
    ]);

    expect(listIds(result.kept)).toEqual([survivor]);
    expect(result.duplicates).toHaveLength(1);
  });

  it.each(['in_scope', 'unclear', undefined] as const)(
    'never removes a repeat labelled %s',
    (scope) => {
      const result = filterByScope([
        { ...base, scope },
        { ...base, id: 'second', scope },
      ]);

      expect(listIds(result.kept)).toEqual(['first', 'second']);
    },
  );
});
