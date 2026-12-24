import type {
  CreateSkillInput,
  Skill,
  SkillImportPreview,
  SkillImportRequest,
  SkillSummary,
  SkillUrlImportRequest,
  SkillVersion,
  SkillVersionSummary,
} from "@devdigest/shared";
import { api } from "@/lib/api";
import type { ISkillVersionVariables, IUpdateSkillVariables } from "./types";

export function fetchSkills(): Promise<SkillSummary[]> {
  return api.get<SkillSummary[]>("/skills");
}

export function fetchSkill(id: string): Promise<Skill> {
  return api.get<Skill>(`/skills/${id}`);
}

export function createSkill(input: CreateSkillInput): Promise<Skill> {
  return api.post<Skill>("/skills", input);
}

export function updateSkill({ id, patch }: IUpdateSkillVariables): Promise<Skill> {
  return api.put<Skill>(`/skills/${id}`, patch);
}

export function deleteSkill(id: string): Promise<{ ok: boolean }> {
  return api.del<{ ok: boolean }>(`/skills/${id}`);
}

export function fetchSkillVersions(id: string): Promise<SkillVersionSummary[]> {
  return api.get<SkillVersionSummary[]>(`/skills/${id}/versions`);
}

export function fetchSkillVersion({ id, version }: ISkillVersionVariables): Promise<SkillVersion> {
  return api.get<SkillVersion>(`/skills/${id}/versions/${version}`);
}

/** Saves the body of an older version as a new version. */
export function restoreSkillVersion({ id, version }: ISkillVersionVariables): Promise<Skill> {
  return api.post<Skill>(`/skills/${id}/versions/${version}/restore`);
}

/** Parses an uploaded .md or .zip on the server. Saves nothing. */
export function previewSkillImport(request: SkillImportRequest): Promise<SkillImportPreview> {
  return api.post<SkillImportPreview>("/skills/import/preview", request);
}

/** Downloads a Markdown file from a link on the server and parses it. Saves nothing. */
export function previewSkillUrlImport(request: SkillUrlImportRequest): Promise<SkillImportPreview> {
  return api.post<SkillImportPreview>("/skills/import/url-preview", request);
}

/** Checks a saved skill for prompt injection. Switches it off unless it passes. */
export function checkSkillInjection(id: string): Promise<Skill> {
  return api.post<Skill>(`/skills/${id}/injection-check`);
}
