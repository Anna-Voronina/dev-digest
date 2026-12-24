import type { UpdateSkillInput } from "@devdigest/shared";

/** What the update mutation takes: the skill id and the fields to change. */
export interface IUpdateSkillVariables {
  id: string;
  patch: UpdateSkillInput;
}

/** One stored version of a skill, as the version requests address it. */
export interface ISkillVersionVariables {
  id: string;
  version: number;
}

/** A unified diff between two bodies, in the shape the diff viewer reads. */
export interface ISkillBodyDiff {
  patch: string;
  additions: number;
  deletions: number;
}
