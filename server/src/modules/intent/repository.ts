import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { IntentStore } from './ports.js';
import type { IntentPr, SavedIntent } from './types.js';

/** Intent data access: `pr_intent`, and the PR an intent is made from. */
export class IntentRepository implements IntentStore {
  constructor(private db: Db) {}

  async findPr(workspaceId: string, prId: string): Promise<IntentPr | undefined> {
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
      .select({ path: t.prFiles.path, patch: t.prFiles.patch })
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
        owner: row.repo.owner,
        name: row.repo.name,
        defaultBranch: row.repo.defaultBranch,
      },
      files,
    };
  }

  async findIntent(workspaceId: string, prId: string): Promise<SavedIntent | undefined> {
    const [row] = await this.db
      .select({ intent: t.prIntent })
      .from(t.prIntent)
      .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.prIntent.prId))
      .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.prIntent.prId, prId)));

    if (!row) {
      return undefined;
    }

    const { intent } = row;

    return {
      pr_id: intent.prId,
      summary: intent.summary,
      in_scope: intent.inScope,
      out_of_scope: intent.outOfScope,
      confidence: intent.confidence,
      sources: intent.sources,
      provider: intent.provider,
      model: intent.model,
      generated_at: intent.generatedAt.toISOString(),
      inputHash: intent.inputHash,
    };
  }

  async saveIntent(workspaceId: string, intent: SavedIntent): Promise<void> {
    const [pull] = await this.db
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .where(
        and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, intent.pr_id)),
      );

    // The PR was deleted while the model was answering.
    if (!pull) {
      return;
    }

    const values = {
      summary: intent.summary,
      inScope: intent.in_scope,
      outOfScope: intent.out_of_scope,
      confidence: intent.confidence,
      sources: intent.sources,
      inputHash: intent.inputHash,
      provider: intent.provider,
      model: intent.model,
      generatedAt: new Date(intent.generated_at),
    };

    await this.db
      .insert(t.prIntent)
      .values({ prId: intent.pr_id, ...values })
      .onConflictDoUpdate({ target: t.prIntent.prId, set: values });
  }
}
