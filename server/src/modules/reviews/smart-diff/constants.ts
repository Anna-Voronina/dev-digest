import type { SmartDiffRole } from '@devdigest/shared';

/** The order of the groups in the response. */
export const ROLE_ORDER: readonly SmartDiffRole[] = [
  'core',
  'tests',
  'wiring',
  'docs',
  'boilerplate',
];
