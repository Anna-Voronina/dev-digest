import { diffLines } from 'diff';
import type { SkillVersionSummary } from '@devdigest/shared';
import { VERSION_DIFF_MAX_EDITS, VERSION_LIST_MAX_EDITS } from './constants.js';
import type { LineChangeCounts, SkillVersionHistory } from './types.js';

/**
 * Every version of a skill, newest first. A stored version only knows when it
 * was replaced, which is the moment the next version was saved. So a version's
 * own date comes from the version before it, and the first one's from the skill.
 */
export function buildSkillVersionSummaries(history: SkillVersionHistory): SkillVersionSummary[] {
  const { current, skillCreatedAt, archived } = history;
  const archivedByVersion = new Map(
    archived.map((entry) => {
      return [entry.version, entry] as const;
    }),
  );
  const newestFirst = [current, ...archived].sort((first, second) => {
    return second.version - first.version;
  });
  let editsLeft = VERSION_LIST_MAX_EDITS;

  return newestFirst.map((entry) => {
    const previous = archivedByVersion.get(entry.version - 1);
    const savedAt = previous?.replacedAt ?? skillCreatedAt;
    let lineChanges: LineChangeCounts | null = null;

    if (previous && editsLeft > 0) {
      const maxEdits = Math.min(VERSION_DIFF_MAX_EDITS, editsLeft);
      lineChanges = countLineChanges(previous.body, entry.body, maxEdits);
      // A comparison that gave up did all the work it was allowed to.
      editsLeft -= lineChanges ? lineChanges.additions + lineChanges.deletions : maxEdits;
    }

    return {
      version: entry.version,
      note: entry.note,
      line_changes: lineChanges,
      created_at: savedAt.toISOString(),
      is_current: entry.version === current.version,
      matches_current: entry.body === current.body,
    };
  });
}

/**
 * Lines added and removed between two bodies. A missing line break at the end
 * doesn't make the last line a changed one, so both counts can be 0. Null when
 * more than `maxEdits` lines differ: the diff runs on the one Node thread and
 * blocks every request.
 */
export function countLineChanges(
  fromBody: string,
  toBody: string,
  maxEdits: number,
): LineChangeCounts | null {
  const changes = diffLines(fromBody, toBody, {
    maxEditLength: maxEdits,
    ignoreNewlineAtEof: true,
  });

  if (!changes) {
    return null;
  }

  let additions = 0;
  let deletions = 0;

  for (const change of changes) {
    if (change.added) {
      additions += change.count;
    } else if (change.removed) {
      deletions += change.count;
    }
  }

  return { additions, deletions };
}
