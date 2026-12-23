import { structuredPatch } from "diff";
import type { Skill, SkillSource, UpdateSkillInput } from "@devdigest/shared";
import {
  CHARS_PER_TOKEN,
  SKILL_DIFF_MAX_EDITS,
  SKILL_IMPORT_EXTENSIONS,
  UNTRUSTED_SKILL_SOURCES,
} from "./constants";
import { skillFormSchema, type SkillFormErrorKeysType, type SkillFormValues } from "./schemas";
import type { ISkillBodyDiff } from "./types";

/**
 * Rough token count of a text (characters / 4, rounded up), for the "~N tokens"
 * hints. Must match the server's rule (`estimateTokens` in
 * server/src/modules/reviews/helpers.ts), so the trace and the live log agree.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Case-insensitive filter over a skill's name, description and type. */
export function filterSkills<TSkill extends Skill>(skills: TSkill[], searchText: string): TSkill[] {
  const normalizedText = searchText.trim().toLowerCase();

  if (!normalizedText) {
    return skills;
  }

  return skills.filter((skill) => {
    return `${skill.name} ${skill.description} ${skill.type}`.toLowerCase().includes(normalizedText);
  });
}

/** True when the user did not write the skill body: imported, extracted from a repo, or community. */
export function isUntrustedSource(source: SkillSource): boolean {
  return UNTRUSTED_SKILL_SOURCES.includes(source);
}

/** True when the skill passed the injection check. The server refuses to enable any other. */
export function canEnableSkill(skill: Skill): boolean {
  return skill.injection_check.status === "clean";
}

/** True when a change touches the form's fields, not only the Enabled switch. */
export function hasTextChange({ name, description, type, body }: UpdateSkillInput): boolean {
  return [name, description, type, body].some((field) => {
    return field !== undefined;
  });
}

/** True for a well-formed https link; the server checks where it leads. */
export function isImportableUrl(link: string): boolean {
  try {
    return new URL(link.trim()).protocol === "https:";
  } catch {
    return false;
  }
}

/** True when the file name ends in one of the endings the import accepts. */
export function hasImportableExtension(filename: string): boolean {
  const lowerName = filename.toLowerCase();

  return SKILL_IMPORT_EXTENSIONS.some((extension) => {
    return lowerName.endsWith(extension);
  });
}

/** Base64 of raw bytes, chunked so large files don't overflow the call stack. */
export function encodeBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}

/** The first error message key per field, or an empty object when the values are valid. */
export function getSkillFormErrorKeys(values: SkillFormValues): SkillFormErrorKeysType {
  const result = skillFormSchema.safeParse(values);

  if (result.success) {
    return {};
  }

  const fieldErrors = result.error.flatten().fieldErrors;

  return {
    name: fieldErrors.name?.[0],
    description: fieldErrors.description?.[0],
    body: fieldErrors.body?.[0],
  };
}

/** True when the form values pass the client-side check. */
export function isSkillFormValid(values: SkillFormValues): boolean {
  return skillFormSchema.safeParse(values).success;
}

/** The editable fields of a saved skill, as form values. */
export function toSkillFormValues(skill: Skill): SkillFormValues {
  return { name: skill.name, description: skill.description, type: skill.type, body: skill.body };
}

/** The fields of `values` that differ from the saved skill (an empty object when nothing changed). */
export function getChangedSkillFields(skill: Skill, values: SkillFormValues): Partial<SkillFormValues> {
  const changedFields: Partial<SkillFormValues> = {};

  if (values.name !== skill.name) {
    changedFields.name = values.name;
  }

  if (values.description !== skill.description) {
    changedFields.description = values.description;
  }

  if (values.type !== skill.type) {
    changedFields.type = values.type;
  }

  if (values.body !== skill.body) {
    changedFields.body = values.body;
  }

  return changedFields;
}

/** The text with a line break at its end, added only when it's missing. */
function ensureEndLineBreak(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}

/**
 * Unified diff from one body to another, as hunks only: the diff viewer reads
 * GitHub patches, which have no file header. A missing line break at the end is
 * ignored, so it doesn't mark the last line as changed. An empty patch means the
 * bodies have the same lines; null, that they differ too much to compare.
 */
export function buildSkillBodyDiff(fromBody: string, toBody: string): ISkillBodyDiff | null {
  const comparison = structuredPatch(
    "",
    "",
    ensureEndLineBreak(fromBody),
    ensureEndLineBreak(toBody),
    undefined,
    undefined,
    { maxEditLength: SKILL_DIFF_MAX_EDITS },
  );

  if (!comparison) {
    return null;
  }

  const patchLines = comparison.hunks.flatMap((hunk) => {
    const header = `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`;

    return [header, ...hunk.lines];
  });

  const additions = patchLines.filter((line) => {
    return line.startsWith("+");
  }).length;
  const deletions = patchLines.filter((line) => {
    return line.startsWith("-");
  }).length;

  return { patch: patchLines.join("\n"), additions, deletions };
}
