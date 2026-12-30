import type { PrFindingSummary, PrStatus } from '@devdigest/shared';
import type { FindingRow } from '../../db/rows.js';

export { pickLatestRoundReviewIds, type ReviewRoundRow } from '../_shared/helpers.js';

/**
 * PR-list rollup helpers (pure — no DB / `this`, so they unit-test cleanly).
 *
 * The Pull Requests list shows, per PR: the latest review's SCORE, a FINDINGS
 * severity breakdown, a review STATUS, and the total COST of its completed runs
 * (summed in SQL by the route). The DB `status` column holds GitHub's merge
 * state (open/merged/closed); the review status (needs_review / reviewed /
 * stale) is DERIVED here for OPEN PRs from the commit a review last ran against
 * (`lastReviewedSha`) vs the PR head, plus age.
 */

/** Open PRs whose current head was reviewed but untouched this long read "stale". */
export const STALE_DAYS = 7;

export interface SeverityCounts {
  critical: number;
  warning: number;
  suggestion: number;
}

/** Tally finding severities (CRITICAL / WARNING / SUGGESTION) for one review. Other values are ignored. */
export function rollupSeverities(rows: { severity: string }[]): SeverityCounts {
  const counts: SeverityCounts = { critical: 0, warning: 0, suggestion: 0 };
  for (const row of rows) {
    if (row.severity === 'CRITICAL') counts.critical += 1;
    else if (row.severity === 'WARNING') counts.warning += 1;
    else if (row.severity === 'SUGGESTION') counts.suggestion += 1;
  }
  return counts;
}

/**
 * Review-freshness status for the PR list. Merged/closed PRs keep their GitHub
 * merge state; open PRs map to:
 *  - `needs_review` — never reviewed, OR head moved since the last review
 *  - `stale`        — current head was reviewed but the PR is older than STALE_DAYS
 *  - `reviewed`     — current head reviewed and recent
 */
export function deriveReviewStatus(args: {
  /** DB `status` column = GitHub merge state (open/merged/closed). */
  ghStatus: string;
  lastReviewedSha: string | null;
  headSha: string;
  updatedAt: Date | null;
  now: number;
  staleDays?: number;
}): PrStatus {
  const { ghStatus, lastReviewedSha, headSha, updatedAt, now } = args;
  if (ghStatus === 'merged' || ghStatus === 'closed') return ghStatus as PrStatus;
  if (!lastReviewedSha || lastReviewedSha !== headSha) return 'needs_review';
  const staleMs = (args.staleDays ?? STALE_DAYS) * 86_400_000;
  if (updatedAt && now - updatedAt.getTime() > staleMs) return 'stale';
  return 'reviewed';
}

/** A `findings` row → the slice the PR list's FINDINGS popover shows. */
export function mapFindingToSummary(row: FindingRow): PrFindingSummary {
  return {
    id: row.id,
    severity: row.severity as PrFindingSummary['severity'],
    category: row.category as PrFindingSummary['category'],
    title: row.title,
    file: row.file,
    start_line: row.startLine,
    end_line: row.endLine,
    rationale: row.rationale,
    confidence: row.confidence,
  };
}
