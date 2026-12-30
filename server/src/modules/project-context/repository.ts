import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { AgentAttachmentReader, AttachmentStore } from './ports.js';
import type {
  AgentRunAttachments,
  AttachmentOwner,
  DocumentChange,
  DocumentRepo,
  WorkspaceAttachments,
} from './types.js';

type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Project Context data access: `agent_documents` and `skill_documents`. Neither has a
 * `workspace_id`, so every query goes through the agent or skill that owns the row.
 */
export class ProjectContextRepository implements AttachmentStore, AgentAttachmentReader {
  constructor(private db: Db) {}

  async findRepo(workspaceId: string, repoId: string): Promise<DocumentRepo | undefined> {
    const [repo] = await this.db
      .select({
        id: t.repos.id,
        owner: t.repos.owner,
        name: t.repos.name,
        clonePath: t.repos.clonePath,
      })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.id, repoId)));

    return repo;
  }

  async listAttachments(workspaceId: string, repoId: string): Promise<WorkspaceAttachments> {
    const [agents, skills, agentPaths, skillPaths, activeSkills] = await Promise.all([
      this.db
        .select({ id: t.agents.id, name: t.agents.name })
        .from(t.agents)
        .where(eq(t.agents.workspaceId, workspaceId))
        .orderBy(asc(t.agents.name), asc(t.agents.id)),
      this.db
        .select({ id: t.skills.id, name: t.skills.name })
        .from(t.skills)
        .where(eq(t.skills.workspaceId, workspaceId))
        .orderBy(asc(t.skills.name), asc(t.skills.id)),
      this.db
        .select({ ownerId: t.agentDocuments.agentId, path: t.agentDocuments.path })
        .from(t.agentDocuments)
        .innerJoin(t.agents, eq(t.agents.id, t.agentDocuments.agentId))
        .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agentDocuments.repoId, repoId)))
        .orderBy(asc(t.agentDocuments.order), asc(t.agentDocuments.path)),
      this.db
        .select({ ownerId: t.skillDocuments.skillId, path: t.skillDocuments.path })
        .from(t.skillDocuments)
        .innerJoin(t.skills, eq(t.skills.id, t.skillDocuments.skillId))
        .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skillDocuments.repoId, repoId)))
        .orderBy(asc(t.skillDocuments.order), asc(t.skillDocuments.path)),
      this.db
        .select({ agentId: t.agentSkills.agentId, skillId: t.agentSkills.skillId })
        .from(t.agentSkills)
        .innerJoin(t.agents, eq(t.agents.id, t.agentSkills.agentId))
        .innerJoin(t.skills, eq(t.skills.id, t.agentSkills.skillId))
        .where(
          and(
            eq(t.agents.workspaceId, workspaceId),
            eq(t.skills.workspaceId, workspaceId),
            eq(t.agentSkills.enabled, true),
            eq(t.skills.enabled, true),
          ),
        )
        .orderBy(asc(t.agentSkills.order)),
    ]);

    return {
      agents: agents.map((agent) => {
        const activeSkillIds = activeSkills
          .filter((link) => {
            return link.agentId === agent.id;
          })
          .map((link) => {
            return link.skillId;
          });

        return { ...agent, paths: pickPaths(agentPaths, agent.id), activeSkillIds };
      }),
      skills: skills.map((skill) => {
        return { ...skill, paths: pickPaths(skillPaths, skill.id) };
      }),
    };
  }

  async listEnabledAgentIds(workspaceId: string): Promise<string[]> {
    const rows = await this.db
      .select({ id: t.agents.id })
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.enabled, true)))
      .orderBy(asc(t.agents.name), asc(t.agents.id));

    return rows.map((row) => {
      return row.id;
    });
  }

  async listAgentAttachments(
    workspaceId: string,
    repoId: string,
    agentId: string,
  ): Promise<AgentRunAttachments> {
    const [agentRows, skillRows] = await Promise.all([
      this.db
        .select({ path: t.agentDocuments.path })
        .from(t.agentDocuments)
        .innerJoin(t.agents, eq(t.agents.id, t.agentDocuments.agentId))
        .where(
          and(
            eq(t.agents.workspaceId, workspaceId),
            eq(t.agentDocuments.agentId, agentId),
            eq(t.agentDocuments.repoId, repoId),
          ),
        )
        .orderBy(asc(t.agentDocuments.order), asc(t.agentDocuments.path)),
      this.db
        .select({ skillId: t.skills.id, name: t.skills.name, path: t.skillDocuments.path })
        .from(t.agentSkills)
        .innerJoin(t.agents, eq(t.agents.id, t.agentSkills.agentId))
        .innerJoin(t.skills, eq(t.skills.id, t.agentSkills.skillId))
        .innerJoin(t.skillDocuments, eq(t.skillDocuments.skillId, t.skills.id))
        .where(
          and(
            eq(t.agents.workspaceId, workspaceId),
            eq(t.skills.workspaceId, workspaceId),
            eq(t.agentSkills.agentId, agentId),
            eq(t.agentSkills.enabled, true),
            eq(t.skills.enabled, true),
            eq(t.skillDocuments.repoId, repoId),
          ),
        )
        // The skill id keeps the rows of one skill together when two have the same order.
        .orderBy(
          asc(t.agentSkills.order),
          asc(t.skills.id),
          asc(t.skillDocuments.order),
          asc(t.skillDocuments.path),
        ),
    ]);
    const skills = new Map<string, { name: string; paths: string[] }>();

    for (const { skillId, name, path } of skillRows) {
      const skill = skills.get(skillId) ?? { name, paths: [] };
      skill.paths.push(path);
      skills.set(skillId, skill);
    }

    return {
      paths: agentRows.map((row) => {
        return row.path;
      }),
      skills: [...skills.values()],
    };
  }

  async replaceAttachments(
    workspaceId: string,
    repoId: string,
    owner: AttachmentOwner,
    paths: string[],
  ): Promise<boolean> {
    return this.db.transaction(async (transaction) => {
      // The lock comes first: two saves of one list then run one after the other.
      if (owner.kind === 'agent') {
        const locked = await lockAgents(transaction, workspaceId, [owner.id]);

        if (locked.length === 0) {
          return false;
        }

        await transaction
          .delete(t.agentDocuments)
          .where(
            and(eq(t.agentDocuments.agentId, owner.id), eq(t.agentDocuments.repoId, repoId)),
          );

        if (paths.length > 0) {
          await transaction.insert(t.agentDocuments).values(
            paths.map((path, index) => {
              return { agentId: owner.id, repoId, path, order: index };
            }),
          );
        }

        return true;
      }

      const locked = await lockSkills(transaction, workspaceId, [owner.id]);

      if (locked.length === 0) {
        return false;
      }

      await transaction
        .delete(t.skillDocuments)
        .where(and(eq(t.skillDocuments.skillId, owner.id), eq(t.skillDocuments.repoId, repoId)));

      if (paths.length > 0) {
        await transaction.insert(t.skillDocuments).values(
          paths.map((path, index) => {
            return { skillId: owner.id, repoId, path, order: index };
          }),
        );
      }

      return true;
    });
  }

  async changeAttachments(
    workspaceId: string,
    repoId: string,
    { path, attach, detach }: DocumentChange,
  ): Promise<boolean> {
    const agentIds = [...attach.agent_ids, ...detach.agent_ids];
    const skillIds = [...attach.skill_ids, ...detach.skill_ids];

    return this.db.transaction(async (transaction) => {
      // All agents, then all skills, each by id: two dialogs can't block each other.
      const lockedAgents = await lockAgents(transaction, workspaceId, agentIds);
      const lockedSkills = await lockSkills(transaction, workspaceId, skillIds);

      if (lockedAgents.length !== agentIds.length || lockedSkills.length !== skillIds.length) {
        return false;
      }

      await changeAgentDocument(transaction, repoId, path, attach.agent_ids, detach.agent_ids);
      await changeSkillDocument(transaction, repoId, path, attach.skill_ids, detach.skill_ids);

      return true;
    });
  }
}

async function lockAgents(transaction: Transaction, workspaceId: string, agentIds: string[]) {
  if (agentIds.length === 0) {
    return [];
  }

  return transaction
    .select({ id: t.agents.id })
    .from(t.agents)
    .where(and(eq(t.agents.workspaceId, workspaceId), inArray(t.agents.id, agentIds)))
    .orderBy(asc(t.agents.id))
    .for('update');
}

async function lockSkills(transaction: Transaction, workspaceId: string, skillIds: string[]) {
  if (skillIds.length === 0) {
    return [];
  }

  return transaction
    .select({ id: t.skills.id })
    .from(t.skills)
    .where(and(eq(t.skills.workspaceId, workspaceId), inArray(t.skills.id, skillIds)))
    .orderBy(asc(t.skills.id))
    .for('update');
}

/** The agents must be locked. One that already has the document keeps its place. */
async function changeAgentDocument(
  transaction: Transaction,
  repoId: string,
  path: string,
  attachIds: string[],
  detachIds: string[],
): Promise<void> {
  if (detachIds.length > 0) {
    await transaction
      .delete(t.agentDocuments)
      .where(
        and(
          inArray(t.agentDocuments.agentId, detachIds),
          eq(t.agentDocuments.repoId, repoId),
          eq(t.agentDocuments.path, path),
        ),
      );
  }

  if (attachIds.length === 0) {
    return;
  }

  const saved = await transaction
    .select({
      ownerId: t.agentDocuments.agentId,
      path: t.agentDocuments.path,
      order: t.agentDocuments.order,
    })
    .from(t.agentDocuments)
    .where(
      and(inArray(t.agentDocuments.agentId, attachIds), eq(t.agentDocuments.repoId, repoId)),
    );
  const rows = planAppends(saved, attachIds, path).map(({ ownerId, order }) => {
    return { agentId: ownerId, repoId, path, order };
  });

  if (rows.length > 0) {
    await transaction.insert(t.agentDocuments).values(rows);
  }
}

/** The skills must be locked. One that already has the document keeps its place. */
async function changeSkillDocument(
  transaction: Transaction,
  repoId: string,
  path: string,
  attachIds: string[],
  detachIds: string[],
): Promise<void> {
  if (detachIds.length > 0) {
    await transaction
      .delete(t.skillDocuments)
      .where(
        and(
          inArray(t.skillDocuments.skillId, detachIds),
          eq(t.skillDocuments.repoId, repoId),
          eq(t.skillDocuments.path, path),
        ),
      );
  }

  if (attachIds.length === 0) {
    return;
  }

  const saved = await transaction
    .select({
      ownerId: t.skillDocuments.skillId,
      path: t.skillDocuments.path,
      order: t.skillDocuments.order,
    })
    .from(t.skillDocuments)
    .where(
      and(inArray(t.skillDocuments.skillId, attachIds), eq(t.skillDocuments.repoId, repoId)),
    );
  const rows = planAppends(saved, attachIds, path).map(({ ownerId, order }) => {
    return { skillId: ownerId, repoId, path, order };
  });

  if (rows.length > 0) {
    await transaction.insert(t.skillDocuments).values(rows);
  }
}

/** Where the path goes in each list that doesn't have it: after the highest `order`. */
function planAppends(
  saved: { ownerId: string; path: string; order: number }[],
  ownerIds: string[],
  path: string,
): { ownerId: string; order: number }[] {
  return ownerIds.flatMap((ownerId) => {
    const own = saved.filter((row) => {
      return row.ownerId === ownerId;
    });
    const isAttached = own.some((row) => {
      return row.path === path;
    });

    if (isAttached) {
      return [];
    }

    const order = own.reduce((next, row) => {
      return Math.max(next, row.order + 1);
    }, 0);

    return [{ ownerId, order }];
  });
}

function pickPaths(rows: { ownerId: string; path: string }[], ownerId: string): string[] {
  return rows
    .filter((row) => {
      return row.ownerId === ownerId;
    })
    .map((row) => {
      return row.path;
    });
}
