/** One `kind='review'` review row, as the PR-list FINDINGS rollup consumes it. */
export interface ReviewRoundRow {
  id: string;
  prId: string;
  agentId: string | null;
}

/**
 * PR-list FINDINGS: the latest review round = the newest review per (PR,
 * agent). Unlike COST, which totals every completed run, re-runs are left out
 * here: they would count the same issue twice. Returns the ids of those
 * reviews; their findings make up the column + popover. Reviews without an
 * agent_id (e.g. seeded ones) are grouped as one "agent" per PR. A deleted
 * agent's reviews keep its id, so they still count as that agent's.
 *
 * `reviews` must be newest first (any mix of PRs).
 */
export function pickLatestRoundReviewIds(reviews: ReviewRoundRow[]): string[] {
  const seenKeys = new Set<string>();
  const latestReviewIds: string[] = [];

  for (const review of reviews) {
    // Newest first → the first review seen per (PR, agent) is its latest.
    const key = `${review.prId}:${review.agentId ?? ''}`;
    if (seenKeys.has(key)) continue;

    seenKeys.add(key);
    latestReviewIds.push(review.id);
  }

  return latestReviewIds;
}

/** Ignores summaries. `reviews` must be newest first. */
export function findLatestRoundReviewIds(
  reviews: (ReviewRoundRow & { kind: 'summary' | 'review' })[],
): Set<string> {
  const agentReviews = reviews.filter((review) => {
    return review.kind === 'review';
  });

  return new Set(pickLatestRoundReviewIds(agentReviews));
}
