import type { AttachedDocument, ProjectDocument } from "@devdigest/shared";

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

/** How a document's text is shown: formatted, or exactly as a review sends it. */
export type DocumentViewType = "preview" | "raw";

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
