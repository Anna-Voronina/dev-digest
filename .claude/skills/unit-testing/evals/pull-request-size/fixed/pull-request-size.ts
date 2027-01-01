export type PullRequestSize = 'small' | 'medium' | 'large';

const SMALL_LIMIT = 100;
const MEDIUM_LIMIT = 400;

/**
 * Returns the size of a pull request by its changed lines (additions and deletions together):
 * - small: up to and including 100 lines
 * - medium: 101 to 400 lines
 * - large: more than 400 lines
 */
export function getPullRequestSize(pullRequest: { additions: number; deletions: number }): PullRequestSize {
  const changedLines = pullRequest.additions + pullRequest.deletions;

  if (changedLines <= SMALL_LIMIT) {
    return 'small';
  }

  if (changedLines <= MEDIUM_LIMIT) {
    return 'medium';
  }

  return 'large';
}
