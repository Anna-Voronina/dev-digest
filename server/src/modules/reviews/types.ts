import type { DocumentProblem } from '@devdigest/shared';

/** A skill that goes into an agent's prompt: linked, enabled for the agent, and enabled itself. */
export interface ActiveSkill {
  name: string;
  description: string;
  body: string;
  version: number;
}

/** A project document a review run sends, with where it came from. */
export interface RunDocument {
  path: string;
  text: string;
  tokens: number;
  fromAgent: boolean;
  /** Names of the active skills that brought it. */
  skillNames: string[];
}

export interface RunDocuments {
  /** In prompt order, each path once. */
  sent: RunDocument[];
  skipped: { path: string; reason: DocumentProblem }[];
}
