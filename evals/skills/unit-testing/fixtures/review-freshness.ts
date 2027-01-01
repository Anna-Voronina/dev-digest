export type ReviewFreshness = 'fresh' | 'aging' | 'stale';

const DAY_MS = 24 * 60 * 60 * 1000;
const AGING_AFTER_MS = DAY_MS;
const STALE_AFTER_MS = 7 * DAY_MS;

export function getReviewFreshness(finishedAt: string): ReviewFreshness {
  const ageMs = Date.now() - Date.parse(finishedAt);

  if (ageMs >= STALE_AFTER_MS) {
    return 'stale';
  }

  if (ageMs >= AGING_AFTER_MS) {
    return 'aging';
  }

  return 'fresh';
}
