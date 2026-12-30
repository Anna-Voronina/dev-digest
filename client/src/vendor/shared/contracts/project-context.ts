import { z } from 'zod';

/**
 * Project Context: the Markdown documents of a repository's local copy, and the
 * agents and skills they are attached to.
 */

export const DocumentType = z.enum(['specs', 'docs', 'insights', 'other']);
export type DocumentType = z.infer<typeof DocumentType>;

/** Why a review can't use a document. */
export const DocumentProblem = z.enum(['missing', 'too_large', 'empty']);
export type DocumentProblem = z.infer<typeof DocumentProblem>;

/** A document found in the local copy, so `problem` is never 'missing' here. */
export const ProjectDocument = z.object({
  path: z.string(),
  type: DocumentType,
  size_bytes: z.number().int(),
  /** Estimate: characters / 4, or bytes / 4 for a file that is too large. */
  tokens: z.number().int(),
  problem: DocumentProblem.nullable(),
  /** Agents that have it directly or through an active skill, each counted once. */
  agent_count: z.number().int(),
});
export type ProjectDocument = z.infer<typeof ProjectDocument>;

/** Response of `GET /repos/:id/documents`. */
export const ProjectDocuments = z.object({
  /** False without a local copy: `documents` is then empty and `commit` null. */
  is_cloned: z.boolean(),
  /** Commit of the local copy; null when it can't be read. */
  commit: z.string().nullable(),
  search_pattern: z.string(),
  /** Sorted by path. */
  documents: z.array(ProjectDocument),
});
export type ProjectDocuments = z.infer<typeof ProjectDocuments>;

/** Response of `GET /repos/:id/documents/text`. */
export const ProjectDocumentText = z.object({
  path: z.string(),
  /** Null for a file that is too large. */
  text: z.string().nullable(),
});
export type ProjectDocumentText = z.infer<typeof ProjectDocumentText>;

export const AttachedDocument = z.object({ path: z.string(), type: DocumentType });
export type AttachedDocument = z.infer<typeof AttachedDocument>;

export const SkillAttachments = z.object({
  id: z.string(),
  name: z.string(),
  /** In the saved order. */
  documents: z.array(AttachedDocument),
});
export type SkillAttachments = z.infer<typeof SkillAttachments>;

export const AgentAttachments = SkillAttachments.extend({
  /** Skills that are on, both themselves and for the agent, in the agent's order. */
  active_skill_ids: z.array(z.string()),
});
export type AgentAttachments = z.infer<typeof AgentAttachments>;

/** All agents and skills of the workspace, by name, with their documents in one repository. */
export const ProjectAttachments = z.object({
  agents: z.array(AgentAttachments),
  skills: z.array(SkillAttachments),
});
export type ProjectAttachments = z.infer<typeof ProjectAttachments>;

/** Body of both `PUT` routes: the whole list in order. */
export const SetAttachmentsInput = z.object({ paths: z.array(z.string().min(1)) });
export type SetAttachmentsInput = z.infer<typeof SetAttachmentsInput>;

export const AttachmentTargets = z.object({
  agent_ids: z.array(z.string().uuid()),
  skill_ids: z.array(z.string().uuid()),
});
export type AttachmentTargets = z.infer<typeof AttachmentTargets>;

/** Body of `POST /repos/:id/attachments/changes`. */
export const ChangeAttachmentsInput = z.object({
  path: z.string().min(1),
  attach: AttachmentTargets,
  detach: AttachmentTargets,
});
export type ChangeAttachmentsInput = z.infer<typeof ChangeAttachmentsInput>;
