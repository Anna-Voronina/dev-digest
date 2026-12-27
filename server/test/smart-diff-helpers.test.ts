import { describe, it, expect } from 'vitest';
import { SmartDiff } from '@devdigest/shared';
import { buildSmartDiff, classifyFile } from '../src/modules/reviews/smart-diff/helpers.js';
import type { SmartDiffReview } from '../src/modules/reviews/smart-diff/types.js';

describe('classifyFile', () => {
  it.each([
    // boilerplate
    ['src/__tests__/__snapshots__/x.snap', 'boilerplate'],
    ['pkg/__snapshots__/render.ts', 'boilerplate'],
    ['src/ui/button.snap', 'boilerplate'],
    ['dist/package.json', 'boilerplate'],
    ['dist/a.test.ts', 'boilerplate'],
    ['build/index.js', 'boilerplate'],
    ['package-lock.json', 'boilerplate'],
    ['e2e/package-lock.json', 'boilerplate'],
    ['client/pnpm-lock.yaml', 'boilerplate'],
    ['yarn.lock', 'boilerplate'],
    ['src/api.generated.ts', 'boilerplate'],
    ['public/app.min.js', 'boilerplate'],
    ['dist/README-helper.ts', 'boilerplate'],
    // package.json is wiring in any folder outside the boilerplate folders
    ['package.json', 'wiring'],
    ['server/package.json', 'wiring'],
    ['e2e/package.json', 'wiring'],
    ['test/package.json', 'wiring'],
    // tests
    ['e2e/README.md', 'tests'],
    ['e2e/playwright.config.ts', 'tests'],
    ['src/a.test.ts', 'tests'],
    ['src/a.it.test.ts', 'tests'],
    ['src/a.test.tsx', 'tests'],
    ['src/a.spec.js', 'tests'],
    ['src/a.spec.jsx', 'tests'],
    ['server/test/helpers/pg.ts', 'tests'],
    ['tests/fixtures/data.json', 'tests'],
    ['src/__tests__/a.ts', 'tests'],
    ['test/index.ts', 'tests'],
    ['docs/a.test.ts', 'tests'],
    ['src/README.test.ts', 'tests'],
    // wiring
    ['src/index.ts', 'wiring'],
    ['src/index.js', 'wiring'],
    ['vitest.config.ts', 'wiring'],
    ['README.config.ts', 'wiring'],
    ['tsconfig.build.json', 'wiring'],
    ['.eslintrc.json', 'wiring'],
    ['server/.env.example', 'wiring'],
    ['docker-compose.yml', 'wiring'],
    ['.github/workflows/ci.yml', 'wiring'],
    ['.claude/skills/security/SKILL.md', 'wiring'],
    // docs
    ['README.md', 'docs'],
    ['README.en.md', 'docs'],
    ['README', 'docs'],
    ['README.txt', 'docs'],
    ['CHANGELOG.rst', 'docs'],
    ['CHANGELOG.adoc', 'docs'],
    ['packages/a/CHANGELOG', 'docs'],
    ['docs/diagram.png', 'docs'],
    ['LICENSE', 'docs'],
    ['packages/a/LICENSE', 'docs'],
    // core: everything else, also code that only looks like one of the above
    ['src/config.ts', 'core'],
    ['src/build/plan.ts', 'core'],
    ['src/dist/plan.ts', 'core'],
    ['src/modules/docs/service.ts', 'core'],
    ['src/e2e/runner.ts', 'core'],
    ['src/index.tsx', 'core'],
    ['src/README-helper.ts', 'core'],
    ['README.ts', 'core'],
    ['src/CHANGELOG.py', 'core'],
    ['README.txt.ts', 'core'],
    ['src/READMEHelper.tsx', 'core'],
  ])('%s is %s', (path, role) => {
    expect(classifyFile(path)).toBe(role);
  });
});

describe('buildSmartDiff', () => {
  const ROLES = ['core', 'tests', 'wiring', 'docs', 'boilerplate'];

  function createFile(path: string, additions = 1, deletions = 0) {
    return { path, additions, deletions };
  }

  function createReview(
    id: string,
    agentId: string,
    findings: SmartDiffReview['findings'],
    kind: 'summary' | 'review' = 'review',
  ): SmartDiffReview {
    return { review: { id, prId: 'pr-1', agentId, kind }, findings };
  }

  function createFinding(startLine: number, dismissedAt: Date | null = null, file = 'src/a.ts') {
    return { file, startLine, dismissedAt };
  }

  it('returns all five groups in role order without any file', () => {
    const diff = buildSmartDiff([], []);

    expect(SmartDiff.safeParse(diff).success).toBe(true);
    expect(diff.groups).toEqual(
      ROLES.map((role) => {
        return { role, files: [] };
      }),
    );
    expect(diff.split_suggestion).toEqual({ too_big: false, total_lines: 0, proposed_splits: [] });
  });

  it('groups the files before the first review, sorted by path, and sums their lines', () => {
    const diff = buildSmartDiff(
      [
        createFile('src/c.ts', 10, 2),
        createFile('pnpm-lock.yaml', 100, 50),
        createFile('src/a.ts', 3, 1),
        createFile('src/b.test.ts', 4, 0),
        createFile('src/b.ts', 0, 5),
      ],
      [],
    );

    const pathsByRole = diff.groups.map((group) => {
      return [
        group.role,
        group.files.map((file) => {
          return file.path;
        }),
      ];
    });
    expect(pathsByRole).toEqual([
      ['core', ['src/a.ts', 'src/b.ts', 'src/c.ts']],
      ['tests', ['src/b.test.ts']],
      ['wiring', []],
      ['docs', []],
      ['boilerplate', ['pnpm-lock.yaml']],
    ]);
    expect(diff.groups[0]!.files[0]).toEqual({
      path: 'src/a.ts',
      additions: 3,
      deletions: 1,
      finding_lines: [],
    });
    expect(diff.split_suggestion).toEqual({ too_big: false, total_lines: 175, proposed_splits: [] });
  });

  it('lists the start lines of active findings of the latest round, sorted and unique', () => {
    // Newest first, as the reader returns them.
    const reviews = [
      createReview('summary-new', 'sec', [createFinding(90)], 'summary'),
      createReview('sec-new', 'sec', [
        createFinding(30),
        createFinding(4),
        createFinding(30),
        createFinding(50, new Date('2026-12-01T00:00:00Z')),
      ]),
      // An accepted finding has no `dismissedAt`, so it arrives like an open one.
      createReview('perf', 'perf', [createFinding(12), createFinding(4)]),
      createReview('sec-old', 'sec', [createFinding(77)]),
    ];

    const diff = buildSmartDiff([createFile('src/a.ts')], reviews);

    expect(diff.groups[0]!.files[0]!.finding_lines).toEqual([4, 12, 30]);
  });
});
