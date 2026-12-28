import type { SmartDiffRole } from '@devdigest/shared';
import { TEST_PATH_PATTERNS } from '../../_shared/constants.js';

/** The order of the groups in the response. */
export const ROLE_ORDER: readonly SmartDiffRole[] = [
  'core',
  'tests',
  'wiring',
  'docs',
  'boilerplate',
];

/**
 * Rules for a file's role, checked in this order: the first match wins, and a
 * path that matches nothing is `core`.
 *
 * Wiring appears twice on purpose: `package.json` comes before the tests rule,
 * so `e2e/package.json` is wiring.
 *
 * Folder patterns such as `dist/` and `docs/` are tied to the repo root, because
 * code in `src/build/` or `src/modules/docs/` must not be hidden.
 *
 * Paths come from the PR's author: keep the patterns small and separate, so none
 * of them can backtrack badly.
 */
export const CLASSIFICATION_RULES: readonly {
  role: SmartDiffRole;
  patterns: readonly RegExp[];
}[] = [
  {
    role: 'boilerplate',
    patterns: [
      /\.lock$/,
      /(^|\/)(pnpm-lock\.yaml|package-lock\.json)$/,
      /^(dist|build)\//,
      /(^|\/)__snapshots__\//,
      /\.snap$/,
      /\.generated\.[^/]+$/,
      /\.min\.js$/,
    ],
  },
  {
    role: 'wiring',
    patterns: [/(^|\/)package\.json$/],
  },
  {
    role: 'tests',
    patterns: TEST_PATH_PATTERNS,
  },
  {
    role: 'wiring',
    patterns: [
      /(^|\/)index\.[jt]s$/,
      /\.config\.[^/]+$/,
      /(^|\/)tsconfig[^/]*\.json$/,
      /(^|\/)\.eslintrc[^/]*$/,
      /(^|\/)\.env[^/]*$/,
      /(^|\/)docker-compose[^/]*\.yml$/,
      /^\.github\//,
      /^\.claude\//,
    ],
  },
  {
    role: 'docs',
    patterns: [
      /\.md$/,
      /^docs\//,
      // No ending or a text ending only, so `README-helper.ts` isn't hidden.
      /(^|\/)(README|CHANGELOG)(\.(txt|rst|adoc))?$/,
      /(^|\/)LICENSE$/,
    ],
  },
];
