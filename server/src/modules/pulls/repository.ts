import { and, eq } from 'drizzle-orm';
import type { PrDetail } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

/** Pull request data access. The only place that replaces a PR's files and commits. */
export class PullRepository {
  constructor(private db: Db) {}

  /** Save the PR's data, files and commits as GitHub returned them, in one transaction. */
  async saveRefresh(workspaceId: string, prId: string, detail: PrDetail): Promise<void> {
    await this.db.transaction(async (transaction) => {
      // Updated first: the row lock makes parallel refreshes wait, so files aren't inserted twice.
      const updated = await transaction
        .update(t.pullRequests)
        .set({
          title: detail.title,
          body: detail.body ?? null,
          branch: detail.branch,
          base: detail.base,
          headSha: detail.head_sha,
          additions: detail.additions,
          deletions: detail.deletions,
          filesCount: detail.files_count,
        })
        .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)))
        .returning({ id: t.pullRequests.id });

      if (updated.length === 0) {
        return;
      }

      await transaction.delete(t.prFiles).where(eq(t.prFiles.prId, prId));

      if (detail.files.length > 0) {
        await transaction.insert(t.prFiles).values(
          detail.files.map((file) => {
            return {
              prId,
              path: file.path,
              additions: file.additions,
              deletions: file.deletions,
              patch: file.patch ?? null,
            };
          }),
        );
      }

      await transaction.delete(t.prCommits).where(eq(t.prCommits.prId, prId));

      if (detail.commits.length > 0) {
        await transaction.insert(t.prCommits).values(
          detail.commits.map((commit) => {
            return {
              prId,
              sha: commit.sha,
              message: commit.message,
              author: commit.author,
              committedAt: commit.committed_at ? new Date(commit.committed_at) : null,
            };
          }),
        );
      }
    });
  }
}
