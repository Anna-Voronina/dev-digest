import { and, asc, desc, eq } from 'drizzle-orm';
import type { ConventionCandidate, ConventionScan, ConventionsOverview } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { ConventionStore } from './ports.js';
import type { ConventionPatch, ConventionRepo, ScanResult } from './types.js';

type ConventionRow = typeof t.conventions.$inferSelect;

/** Conventions data access: `conventions`, and the last-scan columns of `repos`. */
export class ConventionsRepository implements ConventionStore {
  constructor(private db: Db) {}

  async findRepo(workspaceId: string, repoId: string): Promise<ConventionRepo | undefined> {
    const [row] = await this.db
      .select({ id: t.repos.id, owner: t.repos.owner, name: t.repos.name, clonePath: t.repos.clonePath })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));

    return row;
  }

  async getOverview(workspaceId: string, repoId: string): Promise<ConventionsOverview | undefined> {
    const [repo] = await this.db
      .select({
        scannedAt: t.repos.conventionsScannedAt,
        sampleCount: t.repos.conventionsSampleCount,
      })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));

    if (!repo) {
      return undefined;
    }

    const rows = await this.db
      .select()
      .from(t.conventions)
      .where(and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.repoId, repoId)))
      // The id makes the order stable, so cards don't jump after an edit.
      .orderBy(desc(t.conventions.confidence), asc(t.conventions.id));

    return {
      candidates: rows.map(mapConventionRow),
      last_scan: mapLastScan(repo.scannedAt, repo.sampleCount),
    };
  }

  async saveScan(workspaceId: string, repoId: string, scan: ScanResult): Promise<number> {
    return this.db.transaction(async (transaction) => {
      await transaction
        .delete(t.conventions)
        .where(
          and(
            eq(t.conventions.workspaceId, workspaceId),
            eq(t.conventions.repoId, repoId),
            eq(t.conventions.status, 'pending'),
          ),
        );

      // Read after the delete, which waits for a decision being saved right now.
      // Only decided cards are left, including ones decided during the model call.
      const decided = await transaction
        .select()
        .from(t.conventions)
        .where(and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.repoId, repoId)));
      const conventions = scan.selectNew(
        decided.map((row) => {
          return { rule: row.rule, evidencePath: row.evidencePath, evidenceSnippet: row.evidenceSnippet };
        }),
      );

      if (conventions.length > 0) {
        await transaction.insert(t.conventions).values(
          conventions.map((convention) => {
            return { workspaceId, repoId, evidenceCommitSha: scan.commitSha, ...convention };
          }),
        );
      }

      await transaction
        .update(t.repos)
        .set({ conventionsScannedAt: scan.scannedAt, conventionsSampleCount: scan.sampleCount })
        .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));

      return conventions.length;
    });
  }

  async updateConvention(
    workspaceId: string,
    conventionId: string,
    patch: ConventionPatch,
  ): Promise<ConventionCandidate | undefined> {
    const [row] = await this.db
      .update(t.conventions)
      .set({
        ...(patch.rule !== undefined ? { rule: patch.rule } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
      })
      .where(and(eq(t.conventions.workspaceId, workspaceId), eq(t.conventions.id, conventionId)))
      .returning();

    return row ? mapConventionRow(row) : undefined;
  }
}

function mapConventionRow(row: ConventionRow): ConventionCandidate {
  return {
    id: row.id,
    rule: row.rule,
    category: row.category,
    evidence_path: row.evidencePath,
    evidence_snippet: row.evidenceSnippet,
    evidence_start_line: row.evidenceStartLine,
    evidence_end_line: row.evidenceEndLine,
    evidence_commit_sha: row.evidenceCommitSha,
    confidence: row.confidence,
    status: row.status,
  };
}

function mapLastScan(scannedAt: Date | null, sampleCount: number | null): ConventionScan | null {
  if (!scannedAt) {
    return null;
  }

  return { scanned_at: scannedAt.toISOString(), sample_count: sampleCount ?? 0 };
}
