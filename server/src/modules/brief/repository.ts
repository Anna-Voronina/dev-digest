import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { BriefStore } from './ports.js';
import { SavedBrief, type BriefPr } from './types.js';

/** Brief data access: `pr_brief`, and the PR a brief is made from. */
export class BriefRepository implements BriefStore {
  constructor(private db: Db) {}

  async findPr(workspaceId: string, prId: string): Promise<BriefPr | undefined> {
    const [row] = await this.db
      .select({ pull: t.pullRequests, repo: t.repos })
      .from(t.pullRequests)
      .innerJoin(t.repos, eq(t.repos.id, t.pullRequests.repoId))
      .where(
        and(
          eq(t.pullRequests.workspaceId, workspaceId),
          eq(t.pullRequests.id, prId),
          eq(t.repos.workspaceId, workspaceId),
        ),
      );

    if (!row) {
      return undefined;
    }

    const files = await this.db
      .select({
        path: t.prFiles.path,
        patch: t.prFiles.patch,
        additions: t.prFiles.additions,
        deletions: t.prFiles.deletions,
      })
      .from(t.prFiles)
      .where(eq(t.prFiles.prId, prId))
      .orderBy(asc(t.prFiles.path));

    return {
      id: row.pull.id,
      number: row.pull.number,
      title: row.pull.title,
      body: row.pull.body,
      branch: row.pull.branch,
      base: row.pull.base,
      headSha: row.pull.headSha,
      filesCount: row.pull.filesCount,
      repo: {
        id: row.repo.id,
        owner: row.repo.owner,
        name: row.repo.name,
        defaultBranch: row.repo.defaultBranch,
        clonePath: row.repo.clonePath,
      },
      files,
    };
  }

  async findBrief(workspaceId: string, prId: string): Promise<SavedBrief | undefined> {
    const [row] = await this.db
      .select({ json: t.prBrief.json })
      .from(t.prBrief)
      .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.prBrief.prId))
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.prBrief.prId, prId)));

    // A value of another shape counts as no brief, so that a new one can be generated.
    return SavedBrief.safeParse(row?.json).data;
  }

  async saveBrief(workspaceId: string, prId: string, brief: SavedBrief): Promise<void> {
    const [pull] = await this.db
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));

    // The PR was deleted while the model was answering.
    if (!pull) {
      return;
    }

    await this.db
      .insert(t.prBrief)
      .values({ prId, json: brief })
      .onConflictDoUpdate({ target: t.prBrief.prId, set: { json: brief } });
  }
}
