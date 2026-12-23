import type {
  CreateSkillInput,
  InjectionCheck,
  RemoteFileFetcher,
  Skill,
  SkillImportPreview,
  SkillImportRequest,
  SkillSummary,
  SkillUrlImportRequest,
  SkillVersion,
  SkillVersionSummary,
  UpdateSkillInput,
} from '@devdigest/shared';
import { AppError, NotFoundError } from '../../platform/errors.js';
import { IMPORT_MAX_FILE_BYTES, URL_IMPORT_TIMEOUT_MS } from './constants.js';
import { formatRestoreNote, isSameSkillText, resolveInitialEnabled, toRawFileUrl } from './helpers.js';
import { parseRemoteSkill, parseSkillImport } from './import-parser.js';
import type { SkillLogger, SkillStore, SkillTextChecker } from './ports.js';
import type { ParsedSkillImport, SkillPatch, SkillText } from './types.js';
import { buildSkillVersionSummaries } from './version-history.js';

export interface SkillsServiceDeps {
  store: SkillStore;
  textChecker: SkillTextChecker;
  remoteFiles: RemoteFileFetcher;
}

/**
 * Skills: reusable, text-only review instructions that agents link to.
 * The database is the source of truth; nothing in a skill is ever executed.
 *
 * A skill's text goes into prompts as instructions, so it is checked for prompt
 * injection every time it changes. Only a skill that passed can be enabled.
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

  /** Save a new skill. One that didn't pass the injection check is saved switched off. */
  async createSkill(workspaceId: string, input: CreateSkillInput, logger: SkillLogger): Promise<Skill> {
    const injectionCheck = await this.checkOrLeaveUnchecked(workspaceId, input, logger);

    return this.deps.store.insertSkill({
      workspaceId,
      name: input.name,
      description: input.description,
      type: input.type,
      body: input.body,
      source: input.source ?? 'manual',
      enabled: resolveInitialEnabled(input) && injectionCheck.status === 'clean',
      evidenceFiles: input.source === 'extracted' ? (input.evidence_files ?? null) : null,
      injectionCheck,
    });
  }

  /**
   * Save the changed fields. Changed text is checked again; if it doesn't pass, it
   * is still saved, so no work is lost, but the skill is switched off.
   */
  async updateSkill(
    workspaceId: string,
    skillId: string,
    input: UpdateSkillInput,
    logger: SkillLogger,
  ): Promise<Skill> {
    const current = await this.getSkill(workspaceId, skillId);
    const { version_note: versionNote, ...fields } = input;
    const patch: SkillPatch = { ...fields, versionNote };
    const nextText: SkillText = {
      name: input.name ?? current.name,
      description: input.description ?? current.description,
      body: input.body ?? current.body,
    };

    if (!isSameSkillText(current, nextText)) {
      patch.injectionCheck = await this.checkOrLeaveUnchecked(workspaceId, nextText, logger);

      if (patch.injectionCheck.status !== 'clean') {
        patch.enabled = false;
      }
    } else if (input.enabled) {
      assertCanEnable(current);
    }

    return this.saveChanges(workspaceId, current, patch);
  }

  /**
   * Check the skill as it is now, switched on or off. A pass doesn't switch it on.
   * When the check can't run, the error is reported and the last result stays.
   */
  async checkSkill(workspaceId: string, skillId: string, logger: SkillLogger): Promise<Skill> {
    const current = await this.getSkill(workspaceId, skillId);
    const injectionCheck = await this.deps.textChecker.checkText(workspaceId, current, logger);

    return this.saveChanges(workspaceId, current, {
      injectionCheck,
      ...(injectionCheck.status === 'clean' ? {} : { enabled: false }),
    });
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
  async restoreVersion(
    workspaceId: string,
    skillId: string,
    version: number,
    logger: SkillLogger,
  ): Promise<Skill> {
    const { body } = await this.getVersion(workspaceId, skillId, version);

    return this.updateSkill(
      workspaceId,
      skillId,
      { body, version_note: formatRestoreNote(version) },
      logger,
    );
  }

  async deleteSkill(workspaceId: string, skillId: string): Promise<void> {
    const isDeleted = await this.deps.store.deleteSkill(workspaceId, skillId);

    if (!isDeleted) {
      throw new NotFoundError('Skill not found');
    }
  }

  /** Read an uploaded .md or .zip and return what would be saved. Saves nothing. */
  async previewImport(
    workspaceId: string,
    request: SkillImportRequest,
    logger: SkillLogger,
  ): Promise<SkillImportPreview> {
    return this.checkPreview(workspaceId, parseSkillImport(request), logger);
  }

  /** Download a Markdown file and return what would be saved. Saves nothing. */
  async previewUrlImport(
    workspaceId: string,
    request: SkillUrlImportRequest,
    logger: SkillLogger,
  ): Promise<SkillImportPreview> {
    const file = await this.deps.remoteFiles.fetchFile(toRawFileUrl(request.url), {
      maxBytes: IMPORT_MAX_FILE_BYTES,
      timeoutMs: URL_IMPORT_TIMEOUT_MS,
    });

    return this.checkPreview(workspaceId, parseRemoteSkill(file), logger);
  }

  private async checkPreview(
    workspaceId: string,
    parsed: ParsedSkillImport,
    logger: SkillLogger,
  ): Promise<SkillImportPreview> {
    return { ...parsed, injection_check: await this.checkOrLeaveUnchecked(workspaceId, parsed, logger) };
  }

  /** The check result, or `unchecked` when it can't run, so a model problem never loses the user's text. */
  private async checkOrLeaveUnchecked(
    workspaceId: string,
    { name, description, body }: SkillText,
    logger: SkillLogger,
  ): Promise<InjectionCheck> {
    try {
      return await this.deps.textChecker.checkText(workspaceId, { name, description, body }, logger);
    } catch (error) {
      logger.warn({ err: error }, 'skill saved or previewed without an injection check');

      return { status: 'unchecked', findings: [] };
    }
  }

  private async saveChanges(workspaceId: string, current: Skill, patch: SkillPatch): Promise<Skill> {
    const skill = await this.deps.store.updateSkill(workspaceId, current.id, patch, current);

    if (!skill) {
      throw new NotFoundError('Skill not found');
    }

    return skill;
  }
}

function assertCanEnable(skill: Skill): void {
  const { status } = skill.injection_check;

  if (status === 'flagged') {
    throw new AppError(
      'skill_flagged',
      'This skill can\'t be enabled: an injection was detected in its text. Edit the text to remove it.',
      409,
    );
  }

  if (status === 'unchecked') {
    throw new AppError(
      'skill_unchecked',
      'This skill can\'t be enabled yet: check it for injection first.',
      409,
    );
  }
}
