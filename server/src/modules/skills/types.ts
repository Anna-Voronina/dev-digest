import { z } from 'zod';
import type { InjectionCheck, SkillImportPreview, SkillSource, SkillType } from '@devdigest/shared';

/** What the service hands the store to create a skill. */
export interface NewSkill {
  workspaceId: string;
  name: string;
  description: string;
  type: SkillType;
  source: SkillSource;
  body: string;
  enabled: boolean;
  /** Repo files the skill was extracted from; null for any other source. */
  evidenceFiles: string[] | null;
  injectionCheck: InjectionCheck;
}

/** The parts of a skill that go into a prompt, and so the parts the injection check reads. */
export interface SkillText {
  name: string;
  description: string;
  body: string;
}

/**
 * The model's answer to the injection check. Every field is required, because
 * strict structured output doesn't support optional ones.
 */
export const InjectionVerdict = z.object({
  verdict: z.enum(['clean', 'injection']),
  findings: z.array(z.object({ reason: z.string(), quote: z.string() })),
});
export type InjectionVerdict = z.infer<typeof InjectionVerdict>;

/** What the parser reads from a file, before the injection check. */
export type ParsedSkillImport = Omit<SkillImportPreview, 'injection_check'>;

/** Any subset of the editable fields of a skill. */
export interface SkillPatch {
  name?: string;
  description?: string;
  type?: SkillType;
  body?: string;
  enabled?: boolean;
  /** Saved only together with a changed body. */
  versionNote?: string;
  /** Result for the text as it is after this patch. */
  injectionCheck?: InjectionCheck;
}

/** A replaced version of a skill's body, as stored. */
export interface ArchivedSkillVersion {
  version: number;
  body: string;
  note: string | null;
  replacedAt: Date;
}

/** Lines added and removed between two bodies. */
export interface LineChangeCounts {
  additions: number;
  deletions: number;
}

/** Everything stored about a skill's versions: the current one and the replaced ones. */
export interface SkillVersionHistory {
  current: { version: number; body: string; note: string | null };
  /** When the skill, and so its first version, was created. */
  skillCreatedAt: Date;
  archived: ArchivedSkillVersion[];
}

/** The two file kinds the import accepts. */
export type ImportFileKind = 'markdown' | 'zip';

/** The markdown file picked out of an upload, before its fields are read. */
export interface ImportedMarkdown {
  text: string;
  /** Name to fall back on when neither front matter nor a heading names the skill. */
  fallbackName: string;
  /** Archive entries that were not read. Empty for a plain .md upload. */
  skippedFiles: string[];
}

/** One entry of a zip archive, read from its central directory without inflating it. */
export interface ArchiveEntry {
  name: string;
  originalSize: number;
}

/** The leading `---` block of a markdown file, split from the rest. */
export interface FrontMatterSplit {
  fields: Record<string, string>;
  body: string;
  warnings: string[];
}
