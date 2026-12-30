/**
 * Folders of a clone that hold dependencies, build output or git's own data.
 * The code index never walks them, and no document is read from them.
 */
export const EXCLUDED_DIRS = [
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  'out',
  'vendor',
  '.git',
] as const;
