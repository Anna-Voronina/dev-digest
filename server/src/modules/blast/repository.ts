import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { BlastPrStore } from './ports.js';
import type { BlastPr } from './types.js';

/** Blast data access: the PR a map is made for. The index is read through repo-intel. */
export class BlastRepository implements BlastPrStore {
  constructor(private db: Db) {}

  async findPr(workspaceId: string, prId: string): Promise<BlastPr | undefined> {
    const [pull] = await this.db
      .select({
        id: t.pullRequests.id,
        number: t.pullRequests.number,
        filesCount: t.pullRequests.filesCount,
        repoId: t.pullRequests.repoId,
        owner: t.repos.owner,
        name: t.repos.name,
      })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(
        and(
          eq(t.pullRequests.workspaceId, workspaceId),
          eq(t.pullRequests.id, prId),
          eq(t.repos.workspaceId, workspaceId),
        ),
      );

    if (!pull) {
      return undefined;
    }

    const files = await this.db
      .select({
        path: t.prFiles.path,
        additions: t.prFiles.additions,
        deletions: t.prFiles.deletions,
      })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId))
      .orderBy(asc(t.prFiles.path));

    const { owner, name, ...rest } = pull;

    return { ...rest, repo: { owner, name }, files };
  }
}
