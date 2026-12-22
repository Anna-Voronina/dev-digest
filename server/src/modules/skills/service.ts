import type {
  CreateSkillInput,
  Skill,
  SkillImportPreview,
  SkillImportRequest,
  SkillSummary,
  SkillVersion,
  SkillVersionSummary,
  UpdateSkillInput,
} from '@devdigest/shared';
import { NotFoundError } from '../../platform/errors.js';
import { formatRestoreNote, resolveInitialEnabled } from './helpers.js';
import { parseSkillImport } from './import-parser.js';
import type { SkillStore } from './ports.js';
import { buildSkillVersionSummaries } from './version-history.js';

export interface SkillsServiceDeps {
  store: SkillStore;
}

/**
 * Skills: reusable, text-only review instructions that agents link to.
 * The database is the source of truth; nothing in a skill is ever executed.
 */
export class SkillsService {
  constructor(private deps: SkillsServiceDeps) {}

  async listSkills(workspaceId: string): Promise<SkillSummary[]> {
    return this.deps.store.listSkillSummaries(workspaceId);
  }

  async getSkill(workspaceId: string, skillId: string): Promise<Skill> {
    const skill = await this.deps.store.getSkill(workspaceId, skillId);

    if (!skill) {
      throw new NotFoundError('Skill not found');
    }

    return skill;
  }

  async createSkill(workspaceId: string, input: CreateSkillInput): Promise<Skill> {
    return this.deps.store.insertSkill({
      workspaceId,
      name: input.name,
      description: input.description,
      type: input.type,
      body: input.body,
      source: input.source ?? 'manual',
      enabled: resolveInitialEnabled(input),
      evidenceFiles: input.source === 'extracted' ? (input.evidence_files ?? null) : null,
    });
  }

  async updateSkill(workspaceId: string, skillId: string, patch: UpdateSkillInput): Promise<Skill> {
    const { version_note: versionNote, ...fields } = patch;
    const skill = await this.deps.store.updateSkill(workspaceId, skillId, { ...fields, versionNote });

    if (!skill) {
      throw new NotFoundError('Skill not found');
    }

    return skill;
  }

  /** Version history, newest first, without the bodies. */
  async listVersions(workspaceId: string, skillId: string): Promise<SkillVersionSummary[]> {
    const history = await this.deps.store.getVersionHistory(workspaceId, skillId);

    if (!history) {
      throw new NotFoundError('Skill not found');
    }

    return buildSkillVersionSummaries(history);
  }

  async getVersion(workspaceId: string, skillId: string, version: number): Promise<SkillVersion> {
    const body = await this.deps.store.getVersionBody(workspaceId, skillId, version);

    if (body === undefined) {
      throw new NotFoundError('Skill version not found');
    }

    return { version, body };
  }

  /**
   * Save an older body as a new version, so the history is never rewritten.
   * Restoring a body equal to the current one saves nothing.
   */
  async restoreVersion(workspaceId: string, skillId: string, version: number): Promise<Skill> {
    const { body } = await this.getVersion(workspaceId, skillId, version);

    return this.updateSkill(workspaceId, skillId, {
      body,
      version_note: formatRestoreNote(version),
    });
  }

  async deleteSkill(workspaceId: string, skillId: string): Promise<void> {
    const isDeleted = await this.deps.store.deleteSkill(workspaceId, skillId);

    if (!isDeleted) {
      throw new NotFoundError('Skill not found');
    }
  }

  /** Read an uploaded .md or .zip and return what would be saved. Saves nothing. */
  previewImport(request: SkillImportRequest): SkillImportPreview {
    return parseSkillImport(request);
  }
}
