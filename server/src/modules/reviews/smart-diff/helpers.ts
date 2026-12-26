import type { SmartDiff, SmartDiffFile, SmartDiffRole } from '@devdigest/shared';
import { findLatestRoundReviewIds } from '../../_shared/helpers.js';
import { CLASSIFICATION_RULES, ROLE_ORDER } from './constants.js';
import type { SmartDiffPrFile, SmartDiffReview } from './types.js';

/** The role of a changed file, decided by its path alone. */
export function classifyFile(path: string): SmartDiffRole {
  const matchingRule = CLASSIFICATION_RULES.find((rule) => {
    return rule.patterns.some((pattern) => {
      return pattern.test(path);
    });
  });

  return matchingRule?.role ?? 'core';
}

/**
 * Start lines of the findings that still count, by file path: those of the
 * latest review round that aren't dismissed. `reviews` must be newest first.
 */
function collectFindingLines(reviews: SmartDiffReview[]): Map<string, Set<number>> {
  const latestReviewIds = findLatestRoundReviewIds(
    reviews.map(({ review }) => {
      return review;
    }),
  );
  const linesByPath = new Map<string, Set<number>>();

  for (const { review, findings } of reviews) {
    if (!latestReviewIds.has(review.id)) {
      continue;
    }

    for (const finding of findings) {
      if (finding.dismissedAt) {
        continue;
      }

      const lines = linesByPath.get(finding.file) ?? new Set<number>();

      lines.add(finding.startLine);
      linesByPath.set(finding.file, lines);
    }
  }

  return linesByPath;
}

/** Groups a PR's files by role. All five groups are returned, also empty ones. */
export function buildSmartDiff(files: SmartDiffPrFile[], reviews: SmartDiffReview[]): SmartDiff {
  const linesByPath = collectFindingLines(reviews);
  const sortedFiles = [...files].sort((first, second) => {
    return first.path.localeCompare(second.path);
  });

  const groups = ROLE_ORDER.map((role) => {
    const roleFiles = sortedFiles.filter((file) => {
      return classifyFile(file.path) === role;
    });
    const groupFiles: SmartDiffFile[] = roleFiles.map((file) => {
      const findingLines = [...(linesByPath.get(file.path) ?? [])].sort((first, second) => {
        return first - second;
      });

      return {
        path: file.path,
        additions: file.additions,
        deletions: file.deletions,
        finding_lines: findingLines,
      };
    });

    return { role, files: groupFiles };
  });

  const totalLines = files.reduce((total, file) => {
    return total + file.additions + file.deletions;
  }, 0);

  return {
    groups,
    split_suggestion: { too_big: false, total_lines: totalLines, proposed_splits: [] },
  };
}
