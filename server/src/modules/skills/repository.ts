import { and, asc, count, eq, lt } from 'drizzle-orm';
import type { InjectionStatus, Skill, SkillSource, SkillSummary, SkillType } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import { AppError } from '../../platform/errors.js';
import { INITIAL_SKILL_VERSION } from './constants.js';
import { isBodyChange, isSameSkillText } from './helpers.js';
import type { SkillStore } from './ports.js';
import type { NewSkill, SkillPatch, SkillVersionHistory } from './types.js';

type SkillRow = typeof t.skills.$inferSelect;

/** Skills data access: `skills`, `skill_versions`, and link counts from `agent_skills`. */
export class SkillsRepository implements SkillStore {
  constructor(private db: Db) {}

  async listSkillSummaries(workspaceId: string): Promise<SkillSummary[]> {
    const rows = await this.db
      .select({ skill: t.skills, agentCount: count(t.agentSkills.agentId) })
      .from(t.skills)
      .leftJoin(t.agentSkills, eq(t.agentSkills.skillId, t.skills.id))
      .where(eq(t.skills.workspaceId, workspaceId))
      .groupBy(t.skills.id)
      .orderBy(asc(t.skills.name), asc(t.skills.createdAt));

    return rows.map((row) => {
      return { ...mapSkillRow(row.skill), agent_count: row.agentCount };
    });
  }

  async getSkill(workspaceId: string, skillId: string): Promise<Skill | undefined> {
    const [row] = await this.db
      .select()
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, skillId)));

    return row ? mapSkillRow(row) : undefined;
  }

  async insertSkill(values: NewSkill): Promise<Skill> {
    const [row] = await this.db
      .insert(t.skills)
      .values({
        workspaceId: values.workspaceId,
        name: values.name,
        description: values.description,
        type: values.type,
        source: values.source,
        body: values.body,
        enabled: values.enabled,
        evidenceFiles: values.evidenceFiles,
        injectionStatus: values.injectionCheck.status,
        injectionFindings: values.injectionCheck.findings,
        version: INITIAL_SKILL_VERSION,
      })
      .returning();

    return mapSkillRow(row!);
  }

  async updateSkill(
    workspaceId: string,
    skillId: string,
    patch: SkillPatch,
    basedOn: Skill,
  ): Promise<Skill | undefined> {
    return this.db.transaction(async (transaction) => {
      // Lock the row so two edits can't both save the same old version.
      const [existing] = await transaction
        .select()
        .from(t.skills)
        .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, skillId)))
        .for('update');

      if (!existing) {
        return undefined;
      }

      if (!isSameSkillText(existing, basedOn) || existing.injectionStatus !== basedOn.injection_check.status) {
        throw new AppError('skill_changed', 'This skill was changed in the meantime. Reload it and try again.', 409);
      }

      const shouldBumpVersion = isBodyChange(existing.body, patch);

      if (shouldBumpVersion) {
        await transaction
          .insert(t.skillVersions)
          .values({
            skillId,
            version: existing.version,
            body: existing.body,
            note: existing.versionNote,
          })
          .onConflictDoNothing();
      }

      const changes = {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.description !== undefined ? { description: patch.description } : {}),
        ...(patch.type !== undefined ? { type: patch.type } : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.injectionCheck !== undefined
          ? { injectionStatus: patch.injectionCheck.status, injectionFindings: patch.injectionCheck.findings }
          : {}),
        ...(shouldBumpVersion
          ? { version: existing.version + 1, versionNote: patch.versionNote || null }
          : {}),
      };

      if (Object.keys(changes).length === 0) {
        return mapSkillRow(existing);
      }

      const [row] = await transaction
        .update(t.skills)
        .set(changes)
        .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, skillId)))
        .returning();

      return row ? mapSkillRow(row) : undefined;
    });
  }

  async getVersionHistory(
    workspaceId: string,
    skillId: string,
  ): Promise<SkillVersionHistory | undefined> {
    const [skill] = await this.db
      .select({
        version: t.skills.version,
        body: t.skills.body,
        note: t.skills.versionNote,
        createdAt: t.skills.createdAt,
      })
      .from(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, skillId)));

    if (!skill) {
      return undefined;
    }

    const archived = await this.db
      .select({
        version: t.skillVersions.version,
        body: t.skillVersions.body,
        note: t.skillVersions.note,
        replacedAt: t.skillVersions.createdAt,
      })
      .from(t.skillVersions)
      // An edit between the two queries archives the version read above; don't list it twice.
      .where(and(eq(t.skillVersions.skillId, skillId), lt(t.skillVersions.version, skill.version)));

    return {
      current: { version: skill.version, body: skill.body, note: skill.note },
      skillCreatedAt: skill.createdAt,
      archived,
    };
  }

  async getVersionBody(
    workspaceId: string,
    skillId: string,
    version: number,
  ): Promise<string | undefined> {
    const [current] = await this.db
      .select({ body: t.skills.body })
      .from(t.skills)
      .where(
        and(
          eq(t.skills.workspaceId, workspaceId),
          eq(t.skills.id, skillId),
          eq(t.skills.version, version),
        ),
      );

    if (current) {
      return current.body;
    }

    const [archived] = await this.db
      .select({ body: t.skillVersions.body })
      .from(t.skillVersions)
      .innerJoin(t.skills, eq(t.skillVersions.skillId, t.skills.id))
      .where(
        and(
          eq(t.skills.workspaceId, workspaceId),
          eq(t.skillVersions.skillId, skillId),
          eq(t.skillVersions.version, version),
        ),
      );

    return archived?.body;
  }

  async deleteSkill(workspaceId: string, skillId: string): Promise<boolean> {
    const rows = await this.db
      .delete(t.skills)
      .where(and(eq(t.skills.workspaceId, workspaceId), eq(t.skills.id, skillId)))
      .returning({ id: t.skills.id });

    return rows.length > 0;
  }
}

function mapSkillRow(row: SkillRow): Skill {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    type: row.type as SkillType,
    source: row.source as SkillSource,
    body: row.body,
    enabled: row.enabled,
    version: row.version,
    evidence_files: row.evidenceFiles ?? null,
    injection_check: { status: row.injectionStatus as InjectionStatus, findings: row.injectionFindings },
  };
}
