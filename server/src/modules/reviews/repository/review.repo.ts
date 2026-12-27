import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type { ScopedFinding } from '@devdigest/shared';
import type { FindingRow, PullRow } from '../../../db/rows.js';
import type { SmartDiffReview } from '../smart-diff/types.js';
import type { RunReview } from '../run-result/types.js';

export type ReviewRow = typeof t.reviews.$inferSelect;

// ---- reviews + findings ---------------------------------------------------

export async function insertReview(
  db: Db,
  values: {
    workspaceId: string;
    prId: string;
    agentId: string | null;
    runId: string | null;
    kind: 'summary' | 'review';
    verdict: string | null;
    summary: string | null;
    score: number | null;
    model: string | null;
  },
): Promise<ReviewRow> {
  const [row] = await db.insert(t.reviews).values(values).returning();
  return row!;
}

export async function insertFindings(
  db: Db,
  reviewId: string,
  findings: ScopedFinding[],
): Promise<FindingRow[]> {
  if (findings.length === 0) return [];
  const rows = await db
    .insert(t.findings)
    .values(
      findings.map((f) => ({
        reviewId,
        file: f.file,
        startLine: f.start_line,
        endLine: f.end_line,
        severity: f.severity,
        category: f.category,
        title: f.title,
        rationale: f.rationale,
        suggestion: f.suggestion ?? null,
        confidence: f.confidence,
        kind: f.kind ?? 'finding',
        trifectaComponents: f.trifecta_components ?? null,
        scope: f.scope ?? null,
      })),
    )
    .returning();
  return rows;
}

/** Reviews for a PR (newest first), each with its findings. */
export async function reviewsForPull(
  db: Db,
  prId: string,
): Promise<{ review: ReviewRow; findings: FindingRow[] }[]> {
  const reviews = await db
    .select()
    .from(t.reviews)
    .where(eq(t.reviews.prId, prId))
    .orderBy(desc(t.reviews.createdAt));
  if (reviews.length === 0) return [];
  const ids = reviews.map((r) => r.id);
  const findings = await db.select().from(t.findings).where(inArray(t.findings.reviewId, ids));
  return reviews.map((review) => ({
    review,
    findings: findings.filter((f) => f.reviewId === review.id),
  }));
}

/** Like `reviewsForPull`, in the same order, with only what the smart diff reads. */
export async function listReviewFindingLines(db: Db, prId: string): Promise<SmartDiffReview[]> {
  const reviews = await db
    .select({
      id: t.reviews.id,
      prId: t.reviews.prId,
      agentId: t.reviews.agentId,
      kind: t.reviews.kind,
    })
    .from(t.reviews)
    .where(eq(t.reviews.prId, prId))
    .orderBy(desc(t.reviews.createdAt));

  if (reviews.length === 0) {
    return [];
  }

  const reviewIds = reviews.map((review) => {
    return review.id;
  });
  const findings = await db
    .select({
      reviewId: t.findings.reviewId,
      file: t.findings.file,
      startLine: t.findings.startLine,
      dismissedAt: t.findings.dismissedAt,
    })
    .from(t.findings)
    .where(inArray(t.findings.reviewId, reviewIds));

  return reviews.map((review) => {
    const reviewFindings = findings.filter((finding) => {
      return finding.reviewId === review.id;
    });

    return { review, findings: reviewFindings };
  });
}

/** The review a run saved, newest first if there are several, with its findings. */
export async function getRunReview(
  db: Db,
  workspaceId: string,
  runId: string,
): Promise<RunReview | undefined> {
  const [review] = await db
    .select({
      id: t.reviews.id,
      verdict: t.reviews.verdict,
      summary: t.reviews.summary,
      score: t.reviews.score,
    })
    .from(t.reviews)
    .where(
      and(
        eq(t.reviews.workspaceId, workspaceId),
        eq(t.reviews.runId, runId),
        eq(t.reviews.kind, 'review'),
      ),
    )
    .orderBy(desc(t.reviews.createdAt))
    .limit(1);

  if (!review) {
    return undefined;
  }

  // `findings` has no workspace column: the review above is already scoped.
  // A fixed order, because a client pages through the findings.
  const rows = await db
    .select()
    .from(t.findings)
    .where(eq(t.findings.reviewId, review.id))
    .orderBy(t.findings.id);
  const findings = rows.map((row) => {
    return {
      severity: row.severity,
      category: row.category,
      title: row.title,
      file: row.file,
      start_line: row.startLine,
      end_line: row.endLine,
      rationale: row.rationale,
      suggestion: row.suggestion,
      dismissed_at: row.dismissedAt?.toISOString() ?? null,
    };
  });

  return { verdict: review.verdict, summary: review.summary, score: review.score, findings };
}

export async function getReview(db: Db, reviewId: string): Promise<ReviewRow | undefined> {
  const [row] = await db.select().from(t.reviews).where(eq(t.reviews.id, reviewId));
  return row;
}

/** Delete a whole review (one agent's run) + its findings (cascade), scoped
 *  to the workspace. Returns false if not found in the workspace. */
export async function deleteReview(
  db: Db,
  workspaceId: string,
  reviewId: string,
): Promise<boolean> {
  const rows = await db
    .delete(t.reviews)
    .where(and(eq(t.reviews.workspaceId, workspaceId), eq(t.reviews.id, reviewId)))
    .returning({ id: t.reviews.id });
  return rows.length > 0;
}

// ---- finding actions ------------------------------------------------------

export async function getFinding(db: Db, findingId: string): Promise<FindingRow | undefined> {
  const [row] = await db.select().from(t.findings).where(eq(t.findings.id, findingId));
  return row;
}

/** Resolve workspace_id + pr_id for a finding (via review → pr). */
export async function findingContext(
  db: Db,
  findingId: string,
): Promise<{ finding: FindingRow; review: ReviewRow; pull: PullRow } | undefined> {
  const finding = await getFinding(db, findingId);
  if (!finding) return undefined;
  const review = await getReview(db, finding.reviewId);
  if (!review) return undefined;
  const [pull] = await db
    .select()
    .from(t.pullRequests)
    .where(eq(t.pullRequests.id, review.prId));
  if (!pull) return undefined;
  return { finding, review, pull };
}

export async function setFindingAccepted(
  db: Db,
  findingId: string,
  at: Date | null,
): Promise<FindingRow | undefined> {
  const [row] = await db
    .update(t.findings)
    .set({ acceptedAt: at, dismissedAt: null })
    .where(eq(t.findings.id, findingId))
    .returning();
  return row;
}

export async function setFindingDismissed(
  db: Db,
  findingId: string,
  at: Date | null,
): Promise<FindingRow | undefined> {
  const [row] = await db
    .update(t.findings)
    .set({ dismissedAt: at, acceptedAt: null })
    .where(eq(t.findings.id, findingId))
    .returning();
  return row;
}
