import type { ReviewIntent } from '@devdigest/reviewer-core';
import type { ActiveSkill, RunDocuments } from './types.js';

/** Reads the skills a review run puts into an agent's prompt. */
export interface ActiveSkillReader {
  /** Skills enabled on the link AND on the skill, in the agent's link order. */
  listActiveSkills(workspaceId: string, agentId: string): Promise<ActiveSkill[]>;
}

/** Where the preparation of an intent reports its progress: a run's live log. */
export interface PrIntentLogger {
  info(message: string, data?: unknown): void;
  tool(message: string, data?: unknown): void;
  result(message: string, data?: unknown): void;
}

/** Gives a review run the intent of its PR. */
export interface PrIntentReader {
  /** Never rejects: null means "review without intent". */
  ensureIntent(
    workspaceId: string,
    prId: string,
    logger: PrIntentLogger,
  ): Promise<ReviewIntent | null>;
}

/** Reads the project documents a review run puts into an agent's prompt. */
export interface RunDocumentReader {
  /** Those of the agent and its active skills, for the PR's repository. */
  loadRunDocuments(
    workspaceId: string,
    agentId: string,
    repo: { id: string; clonePath: string | null },
  ): Promise<RunDocuments>;
}
