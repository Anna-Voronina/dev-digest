import type { AttachmentTargets, DocumentProblem } from '@devdigest/shared';

/** The repository whose documents are listed, read and attached. */
export interface DocumentRepo {
  id: string;
  owner: string;
  name: string;
  /** Null until the repository is cloned. */
  clonePath: string | null;
}

/** A skill with the paths attached to it in one repository, in their order. */
export interface SkillDocumentList {
  id: string;
  name: string;
  paths: string[];
}

export interface AgentDocumentList extends SkillDocumentList {
  /** Skills that are on, both themselves and for the agent, in the agent's order. */
  activeSkillIds: string[];
}

/** All agents and skills of a workspace, by name, with their documents in one repository. */
export interface WorkspaceAttachments {
  agents: AgentDocumentList[];
  skills: SkillDocumentList[];
}

/** The agent or skill whose list is saved. */
export interface AttachmentOwner {
  kind: 'agent' | 'skill';
  id: string;
}

/** One document, and the agents and skills to attach it to and to detach it from. */
export interface DocumentChange {
  path: string;
  attach: AttachmentTargets;
  detach: AttachmentTargets;
}

/** What one agent brings to a review of one repository. */
export interface AgentRunAttachments {
  /** The agent's own paths, in their order. */
  paths: string[];
  /** Its active skills, in the agent's order. One without documents may be left out. */
  skills: { name: string; paths: string[] }[];
}

/** A document a review sends, with where it came from. */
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
