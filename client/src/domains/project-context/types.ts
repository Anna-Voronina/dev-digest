import type {
  AttachedDocument,
  DocumentProblem,
  DocumentType,
  ProjectDocument,
  ReviewStrategy,
} from "@devdigest/shared";

export interface ISetAgentAttachmentsInput {
  agentId: string;
  /** All attached paths, in order. */
  paths: string[];
}

export interface ISetSkillAttachmentsInput {
  skillId: string;
  /** All attached paths, in order. */
  paths: string[];
}

/** A piece of a document's raw text: the text itself, or the codes of invisible characters. */
export interface IRawTextPart {
  isMark: boolean;
  value: string;
}

export interface IDocumentLinkInput {
  repoFullName: string;
  branch: string;
  /** The path of the document that holds the link. */
  path: string;
  href: string;
}

/** What `countTokens` needs of a document in the list. */
export type CountedDocumentType = Pick<ProjectDocument, "path" | "tokens" | "problem">;

export type SearchableDocumentType = Pick<AttachedDocument, "path">;

/** One document of a Context tab. A missing one has no size, so no token count. */
export interface IDocumentRow {
  path: string;
  /** Null for a missing document that was never saved. */
  type: DocumentType | null;
  problem: DocumentProblem | null;
  tokens: number | null;
}

export interface IAttachableDocumentRow extends IDocumentRow {
  isAttached: boolean;
  /** Saved for the agent or skill, also when it is unchecked and the change isn't saved yet. */
  isSaved: boolean;
}

/** Whose documents a Context tab shows. */
export type DocumentsOwnerType =
  | { kind: "agent"; id: string; strategy: ReviewStrategy }
  | { kind: "skill"; id: string };

/** One agent or skill of the "Attach to…" dialog, as its row shows it. */
export interface IAttachTargetRow {
  id: string;
  name: string;
  isSaved: boolean;
  isChecked: boolean;
  isLocked: boolean;
}

/** A token total before and after the dialog's changes. */
export interface ITokenChange {
  before: number;
  after: number;
}
