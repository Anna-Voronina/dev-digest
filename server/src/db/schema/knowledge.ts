import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, jsonb, timestamp, doublePrecision, integer, vector, index, check } from 'drizzle-orm/pg-core';
import { now } from './_shared';
import { workspaces } from './core';
import { repos } from './repos';

// ============================================================ Knowledge / RAG

export const memory = pgTable(
  'memory',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    repoId: uuid('repo_id').references(() => repos.id, { onDelete: 'cascade' }),
    scope: text('scope', { enum: ['repo', 'global', 'team'] }).notNull(),
    kind: text('kind', {
      enum: ['decision', 'convention', 'preference', 'fact', 'learning'],
    }).notNull(),
    content: text('content').notNull(),
    embedding: vector('embedding', { dimensions: 1536 }),
    confidence: doublePrecision('confidence'),
    sources: jsonb('sources'),
    createdAt: now(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => ({ wsIdx: index('memory_ws_idx').on(t.workspaceId) }),
);

export const conventions = pgTable(
  'conventions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    repoId: uuid('repo_id').references(() => repos.id, { onDelete: 'cascade' }),
    rule: text('rule').notNull(),
    evidencePath: text('evidence_path').notNull(),
    evidenceSnippet: text('evidence_snippet').notNull(),
    // 1-based lines of the snippet in the file, as it was when scanned.
    evidenceStartLine: integer('evidence_start_line').notNull(),
    evidenceEndLine: integer('evidence_end_line').notNull(),
    // The clone's HEAD when the evidence was read, for a GitHub link that keeps
    // pointing at those lines. Null when it couldn't be read.
    evidenceCommitSha: text('evidence_commit_sha'),
    category: text('category').notNull(),
    confidence: doublePrecision('confidence').notNull(),
    status: text('status', { enum: ['pending', 'accepted', 'rejected'] })
      .notNull()
      .default('pending'),
  },
  (t) => ({
    // Every query filters by repo and workspace. repo_id comes first so the repo delete
    // cascade (repo_id alone) can use it as well: Postgres 16 can't skip a leading column.
    repoWsIdx: index('conventions_repo_ws_idx').on(t.repoId, t.workspaceId),
    statusCheck: check('conventions_status_check', sql`${t.status} in ('pending', 'accepted', 'rejected')`),
    confidenceCheck: check('conventions_confidence_check', sql`${t.confidence} between 0 and 1`),
    // It ends up in a GitHub URL. NULL (unknown) passes.
    commitShaCheck: check('conventions_commit_sha_check', sql`${t.evidenceCommitSha} ~ '^[0-9a-f]{7,40}$'`),
    linesCheck: check(
      'conventions_lines_check',
      sql`${t.evidenceStartLine} >= 1 and ${t.evidenceEndLine} >= ${t.evidenceStartLine}`,
    ),
  }),
);
