import type { IntentPr } from '../../src/modules/intent/types.js';

/** A PR as the intent module sees it. */
export function createIntentPr(overrides: Partial<IntentPr> = {}): IntentPr {
  return {
    id: 'pr-1',
    number: 482,
    title: 'Add rate limiting',
    body: 'Why we do it.',
    branch: 'feature/rate-limit',
    base: 'release/2.0',
    headSha: 'head-1',
    filesCount: 1,
    repo: { owner: 'Acme', name: 'Payments', defaultBranch: 'main' },
    files: [{ path: 'src/a.ts', patch: '@@ -1,1 +1,2 @@\n context\n+added' }],
    ...overrides,
  };
}
