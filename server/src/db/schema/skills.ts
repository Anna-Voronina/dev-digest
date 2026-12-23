import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, integer, boolean, jsonb, primaryKey, check } from 'drizzle-orm/pg-core';
import { now } from './_shared';
import { workspaces } from './core';

export const skills = pgTable(
  'skills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull(),
    type: text('type', { enum: ['rubric', 'convention', 'security', 'custom'] }).notNull(),
    source: text('source', {
      enum: ['manual', 'imported_url', 'imported_file', 'extracted', 'community'],
    }).notNull(),
    body: text('body').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    version: integer('version').notNull().default(1),
    /** What changed in the current version; moves to `skill_versions.note` when the body is replaced. */
    versionNote: text('version_note'),
    evidenceFiles: jsonb('evidence_files').$type<string[]>(),
    /** Result of the injection check on the current name, description and body. */
    injectionStatus: text('injection_status', { enum: ['unchecked', 'clean', 'flagged'] })
      .notNull()
      .default('unchecked'),
    injectionFindings: jsonb('injection_findings')
      .$type<{ reason: string; quote: string | null }[]>()
      .notNull()
      .default([]),
    createdAt: now(),
  },
  (t) => ({
    // Skill text goes into prompts as instructions, so the database refuses to enable an unchecked one too.
    enabledOnlyWhenClean: check(
      'skills_enabled_only_when_clean',
      sql`NOT ${t.enabled} OR ${t.injectionStatus} = 'clean'`,
    ),
  }),
);

export const skillVersions = pgTable(
  'skill_versions',
  {
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    body: text('body').notNull(),
    note: text('note'),
    /** When this version was replaced, not when it was written. */
    createdAt: now(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.skillId, t.version] }) }),
);
