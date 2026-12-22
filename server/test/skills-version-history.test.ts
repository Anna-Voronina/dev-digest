import { describe, it, expect } from 'vitest';
import { buildSkillVersionSummaries, countLineChanges } from '../src/modules/skills/version-history.js';

const MAX_EDITS = 100;

function createBody(prefix: string, lineCount: number): string {
  return Array.from({ length: lineCount }, (_value, index) => {
    return `${prefix}${index}`;
  }).join('\n');
}

describe('countLineChanges', () => {
  it('counts added and removed lines', () => {
    expect(countLineChanges('# Rule\n- old\n- same', '# Rule\n- new\n- extra\n- same', MAX_EDITS)).toEqual({
      additions: 2,
      deletions: 1,
    });
  });

  it('counts only the new line when one is added after a last line without a line break', () => {
    expect(countLineChanges('- one\n- two', '- one\n- two\n- three', MAX_EDITS)).toEqual({
      additions: 1,
      deletions: 0,
    });
    expect(countLineChanges('- one', '- one\n', MAX_EDITS)).toEqual({ additions: 0, deletions: 0 });
  });

  it('gives up when more lines differ than allowed', () => {
    expect(countLineChanges(createBody('a', 60), createBody('b', 60), MAX_EDITS)).toBeNull();
  });
});

describe('buildSkillVersionSummaries', () => {
  it('compares each version with the one before it, and leaves the first without counts', () => {
    const versions = buildSkillVersionSummaries({
      current: { version: 3, body: 'one\ntwo\nthree\n', note: null },
      skillCreatedAt: new Date('2026-05-01T00:00:00Z'),
      archived: [
        { version: 1, body: 'one\n', note: null, replacedAt: new Date('2026-05-02T00:00:00Z') },
        { version: 2, body: 'one\ntwo\n', note: 'Added two', replacedAt: new Date('2026-05-03T00:00:00Z') },
      ],
    });

    expect(
      versions.map((entry) => {
        return [entry.version, entry.line_changes, entry.created_at];
      }),
    ).toEqual([
      [3, { additions: 1, deletions: 0 }, '2026-05-03T00:00:00.000Z'],
      [2, { additions: 1, deletions: 0 }, '2026-05-02T00:00:00.000Z'],
      [1, null, '2026-05-01T00:00:00.000Z'],
    ]);
  });

  it('stops counting after a set amount of work, so a long history cannot block the API', () => {
    const versionCount = 50;
    const buildBody = (version: number) => {
      return createBody(version % 2 === 0 ? 'even' : 'odd', 400);
    };
    const startedAt = performance.now();
    const versions = buildSkillVersionSummaries({
      current: { version: versionCount, body: buildBody(versionCount), note: null },
      skillCreatedAt: new Date(),
      archived: Array.from({ length: versionCount - 1 }, (_value, index) => {
        return { version: index + 1, body: buildBody(index + 1), note: null, replacedAt: new Date() };
      }),
    });
    const durationMs = performance.now() - startedAt;
    const countedVersions = versions.filter((entry) => {
      return entry.line_changes !== null;
    });

    // Each rewrite is 800 edits and the budget is 5,000: the six newest are counted.
    expect(countedVersions[0]?.version).toBe(versionCount);
    expect(countedVersions).toHaveLength(6);
    // About 0.1 s; without the budget it takes seconds. The margin is for slow CI machines.
    expect(durationMs).toBeLessThan(1_500);
  });
});
