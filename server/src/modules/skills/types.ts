import type { SkillSource, SkillType } from '@devdigest/shared';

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
}

/** Any subset of the editable fields of a skill. */
export interface SkillPatch {
  name?: string;
  description?: string;
  type?: SkillType;
  body?: string;
  enabled?: boolean;
  /** Saved only together with a changed body. */
  versionNote?: string;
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
