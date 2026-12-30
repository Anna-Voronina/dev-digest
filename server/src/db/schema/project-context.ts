import { pgTable, uuid, text, integer, primaryKey, index } from 'drizzle-orm/pg-core';
import { repos } from './repos';
import { agents } from './agents';
import { skills } from './skills';

// ============================================================ Project Context
// Which documents of a repository are attached to an agent or a skill. Only the
// path is stored: the text stays in the repository's local copy.

export const agentDocuments = pgTable(
  'agent_documents',
  {
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    order: integer('order').notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.agentId, t.repoId, t.path] }),
    // The primary key starts with agent_id, so the cascade when a repository is
    // deleted needs its own index.
    repoIdx: index('agent_documents_repo_id_idx').on(t.repoId),
  }),
);

export const skillDocuments = pgTable(
  'skill_documents',
  {
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    repoId: uuid('repo_id')
      .notNull()
      .references(() => repos.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    order: integer('order').notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.skillId, t.repoId, t.path] }),
    repoIdx: index('skill_documents_repo_id_idx').on(t.repoId),
  }),
);
