import { describe, it, expect } from 'vitest';
import { findLatestRoundReviewIds } from '../src/modules/_shared/helpers.js';

function createReview(id: string, agentId: string | null, kind: 'summary' | 'review' = 'review') {
  return { id, prId: 'pr-1', agentId, kind };
}

describe('findLatestRoundReviewIds', () => {
  it('keeps the newest review of each agent and ignores summaries, also a newer one', () => {
    // Newest first.
    const latestIds = findLatestRoundReviewIds([
      createReview('sec-summary', 'sec', 'summary'),
      createReview('sec-new', 'sec'),
      createReview('perf-only', 'perf'),
      createReview('sec-old', 'sec'),
      createReview('seeded-new', null),
      createReview('seeded-old', null),
      createReview('lone-summary', 'docs', 'summary'),
    ]);

    expect([...latestIds].sort()).toEqual(['perf-only', 'sec-new', 'seeded-new']);
  });
});
