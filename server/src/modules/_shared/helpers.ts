import type { SmartDiffRole } from '@devdigest/shared';
import { AppError } from '../../platform/errors.js';
import { CLASSIFICATION_RULES } from './constants.js';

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

// ---------- Text ----------

/** Cut by whole characters: half an emoji can't be saved. */
export function cutText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }

  return Array.from(text.slice(0, maxChars * 2))
    .slice(0, maxChars)
    .join('');
}

/**
 * Cut a text that is too long after a whole word and mark the cut with "…", which
 * counts towards the limit. A very long word is cut in the middle.
 */
export function cutAtWord(text: string, maxChars: number): string {
  if (cutText(text, maxChars) === text) {
    return text;
  }

  const short = cutText(text, maxChars - 1);
  const lastSpace = short.lastIndexOf(' ');
  const isInsideWord = text[short.length] !== ' ';
  const end = isInsideWord && lastSpace >= short.length / 2 ? lastSpace : short.length;

  return `${short.slice(0, end).replace(/[\s,;:]+$/, '')}…`;
}

/** Plain one-line text that the database accepts. */
export function cleanText(text: string, maxChars: number): string {
  const plain = text
    .replace(/[\p{Cc}\p{Cs}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return cutAtWord(plain, maxChars);
}

// ---------- Errors ----------

/**
 * An error as it may appear in a log or an answer: our own message, or else only
 * the name and status, because a provider's message can quote a key or the input.
 */
export function describeError(error: unknown): string {
  if (error instanceof AppError) {
    return error.message;
  }

  const name = error instanceof Error ? error.name : 'unknown error';
  const status = (error as { status?: unknown } | null)?.status;

  return typeof status === 'number' ? `${name}, status ${status}` : name;
}

// ---------- Files ----------

/** The role of a changed file, decided by its path alone. */
export function classifyFile(path: string): SmartDiffRole {
  const matchingRule = CLASSIFICATION_RULES.find((rule) => {
    return rule.patterns.some((pattern) => {
      return pattern.test(path);
    });
  });

  return matchingRule?.role ?? 'core';
}
