import type {
  FeatureModelChoice,
  FeatureModelId,
  InjectionCheck,
  Skill,
  SkillSummary,
} from '@devdigest/shared';
import type { NewSkill, SkillPatch, SkillText, SkillVersionHistory } from './types.js';

/** Storage for a workspace's skills. Every method is scoped by workspace. */
export interface SkillStore {
  /** All skills with the number of agents each is linked to, by name. */
  listSkillSummaries(workspaceId: string): Promise<SkillSummary[]>;

  getSkill(workspaceId: string, skillId: string): Promise<Skill | undefined>;

  insertSkill(values: NewSkill): Promise<Skill>;

  /**
   * Apply the patch. When the body changes, the old body, version and note are
   * saved to the version history and the version goes up, all in one transaction.
   *
   * `basedOn` is the skill the patch was decided from. When its text or check result has
   * changed since, nothing is saved and a 409 is thrown: the injection check read another text.
   */
  updateSkill(
    workspaceId: string,
    skillId: string,
    patch: SkillPatch,
    basedOn: Skill,
  ): Promise<Skill | undefined>;

  /** The current version and every replaced one. */
  getVersionHistory(workspaceId: string, skillId: string): Promise<SkillVersionHistory | undefined>;

  /** The body of one version, current or replaced; undefined when there is no such version. */
  getVersionBody(workspaceId: string, skillId: string, version: number): Promise<string | undefined>;

  /** Delete the skill; its agent links and versions go with it. False when it didn't exist. */
  deleteSkill(workspaceId: string, skillId: string): Promise<boolean>;
}

/** Runs the injection check. Throws when it can't give an answer. */
export interface SkillTextChecker {
  checkText(workspaceId: string, text: SkillText, logger: SkillLogger): Promise<InjectionCheck>;
}

/** The provider and model a workspace uses for a feature. */
export interface FeatureModelReader {
  resolve(workspaceId: string, featureId: FeatureModelId): Promise<FeatureModelChoice>;
}

export interface SkillLogger {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
}
