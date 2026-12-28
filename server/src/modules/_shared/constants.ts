/**
 * Values that several modules share.
 */

/**
 * Repo-relative paths of test files. Smart Diff groups them as `tests`, and the
 * blast radius marks and orders such callers. The PR's author chooses the paths,
 * so never hide a finding or a caller only because a path matches.
 */
export const TEST_PATH_PATTERNS: readonly RegExp[] = [
  /\.(test|spec)\.[jt]sx?$/,
  /(^|\/)(test|tests|__tests__)\//,
  /^e2e\//,
];
