import type {
  ChangeAttachmentsInput,
  LocalDocument,
  LocalDocumentReader,
  ProjectAttachments,
  ProjectDocuments,
  ProjectDocumentText,
} from '@devdigest/shared';
import {
  BadRequestError,
  ExternalServiceError,
  NotFoundError,
} from '../../platform/errors.js';
import {
  countAgentsByPath,
  countDocumentTokens,
  findAttachRefusal,
  findDocumentProblem,
  findDuplicates,
  getDocumentType,
  toProjectAttachments,
} from './helpers.js';
import type { AttachmentStore, HeadCommitReader, ProjectContextLogger } from './ports.js';
import type { AttachmentOwner, DocumentRepo, WorkspaceAttachments } from './types.js';

export interface ProjectContextServiceDeps {
  store: AttachmentStore;
  documentReader: LocalDocumentReader;
  headReader: HeadCommitReader;
  /** The glob or globs the reader matches, shown to the user. */
  searchPattern: string;
}

/**
 * The documents of a repository's local copy, and the agents and skills they are
 * attached to. Calls neither GitHub nor a model.
 */
export class ProjectContextService {
  constructor(private deps: ProjectContextServiceDeps) {}

  async listDocuments(
    workspaceId: string,
    repoId: string,
    logger: ProjectContextLogger,
  ): Promise<ProjectDocuments> {
    const repo = await this.loadRepo(workspaceId, repoId);
    const documents = await this.findDocuments(repo, logger);

    if (documents === null) {
      return {
        is_cloned: false,
        commit: null,
        search_pattern: this.deps.searchPattern,
        documents: [],
      };
    }

    const commit = await this.readCommit(repo, logger);
    const attachments = await this.deps.store.listAttachments(workspaceId, repo.id);
    const agentCounts = countAgentsByPath(attachments);

    return {
      is_cloned: true,
      commit,
      search_pattern: this.deps.searchPattern,
      documents: documents.map((document) => {
        return {
          path: document.path,
          type: getDocumentType(document.path),
          size_bytes: document.sizeBytes,
          tokens: countDocumentTokens(document),
          problem: findDocumentProblem(document),
          agent_count: agentCounts.get(document.path) ?? 0,
        };
      }),
    };
  }

  async getDocumentText(
    workspaceId: string,
    repoId: string,
    path: string,
  ): Promise<ProjectDocumentText> {
    const { clonePath } = await this.loadRepo(workspaceId, repoId);
    const document = clonePath
      ? await this.deps.documentReader.readDocument(clonePath, path)
      : null;

    if (!document) {
      throw new NotFoundError('Document not found');
    }

    return { path: document.path, text: document.text };
  }

  async getAttachments(workspaceId: string, repoId: string): Promise<ProjectAttachments> {
    const repo = await this.loadRepo(workspaceId, repoId);

    return this.loadAttachments(workspaceId, repo.id);
  }

  /** Replaces the list of one agent or skill; the array order is the prompt order. */
  async setAttachments(
    workspaceId: string,
    repoId: string,
    owner: AttachmentOwner,
    paths: string[],
    logger: ProjectContextLogger,
  ): Promise<ProjectAttachments> {
    const repo = await this.loadRepo(workspaceId, repoId);
    const attachments = await this.deps.store.listAttachments(workspaceId, repo.id);
    // The database answers with lower-case ids.
    const target = { kind: owner.kind, id: owner.id.toLowerCase() };
    const lists = target.kind === 'agent' ? attachments.agents : attachments.skills;
    const list = lists.find((candidate) => {
      return candidate.id === target.id;
    });

    if (!list) {
      throw createOwnerNotFoundError(target);
    }

    const [duplicate] = findDuplicates(paths);

    if (duplicate !== undefined) {
      throw new BadRequestError(`"${duplicate}" is named twice.`);
    }

    // A saved path is never checked again, so a list with a missing document can still be saved.
    const savedPaths = new Set(list.paths);
    const newPaths = paths.filter((path) => {
      return !savedPaths.has(path);
    });
    await this.assertAttachable(repo, newPaths, logger);

    const isSaved = await this.deps.store.replaceAttachments(workspaceId, repo.id, target, paths);

    if (!isSaved) {
      throw createOwnerNotFoundError(target);
    }

    return this.loadAttachments(workspaceId, repo.id);
  }

  /** Attaches one document to several agents and skills, and detaches it from others. */
  async changeAttachments(
    workspaceId: string,
    repoId: string,
    input: ChangeAttachmentsInput,
    logger: ProjectContextLogger,
  ): Promise<ProjectAttachments> {
    const repo = await this.loadRepo(workspaceId, repoId);
    const attachments = await this.deps.store.listAttachments(workspaceId, repo.id);
    const { path } = input;
    const attach = {
      agent_ids: toLowerCaseIds(input.attach.agent_ids),
      skill_ids: toLowerCaseIds(input.attach.skill_ids),
    };
    const detach = {
      agent_ids: toLowerCaseIds(input.detach.agent_ids),
      skill_ids: toLowerCaseIds(input.detach.skill_ids),
    };
    const agentIds = [...attach.agent_ids, ...detach.agent_ids];
    const skillIds = [...attach.skill_ids, ...detach.skill_ids];

    assertKnownTargets(attachments, agentIds, skillIds);

    if (findDuplicates(agentIds).length > 0 || findDuplicates(skillIds).length > 0) {
      throw new BadRequestError('An agent or skill can be named only once.');
    }

    const isNewForSome =
      lacksPath(attachments.agents, attach.agent_ids, path) ||
      lacksPath(attachments.skills, attach.skill_ids, path);

    if (isNewForSome) {
      await this.assertAttachable(repo, [path], logger);
    }

    const isSaved = await this.deps.store.changeAttachments(workspaceId, repo.id, {
      path,
      attach,
      detach,
    });

    if (!isSaved) {
      throw new NotFoundError('Agent or skill not found');
    }

    return this.loadAttachments(workspaceId, repo.id);
  }

  private async loadRepo(workspaceId: string, repoId: string): Promise<DocumentRepo> {
    const repo = await this.deps.store.findRepo(workspaceId, repoId);

    if (!repo) {
      throw new NotFoundError('Repository not found');
    }

    return repo;
  }

  private async loadAttachments(workspaceId: string, repoId: string): Promise<ProjectAttachments> {
    const attachments = await this.deps.store.listAttachments(workspaceId, repoId);

    return toProjectAttachments(attachments);
  }

  /** Null without a local copy. */
  private async findDocuments(
    repo: DocumentRepo,
    logger: ProjectContextLogger,
  ): Promise<LocalDocument[] | null> {
    if (!repo.clonePath) {
      return null;
    }

    try {
      return await this.deps.documentReader.listDocuments(repo.clonePath);
    } catch (error) {
      // The global handler doesn't log an `AppError`, so its cause would be lost.
      if (error instanceof ExternalServiceError) {
        logger.warn(
          { repoId: repo.id, err: error },
          'project context: the documents of the local copy could not be listed',
        );
      }

      throw error;
    }
  }

  private async readCommit(
    repo: DocumentRepo,
    logger: ProjectContextLogger,
  ): Promise<string | null> {
    try {
      return await this.deps.headReader.currentHead({ owner: repo.owner, name: repo.name });
    } catch (error) {
      logger.warn(
        { repoId: repo.id, err: error },
        'project context: the commit of the local copy could not be read',
      );

      return null;
    }
  }

  /** Every path must be a usable document of the local copy. */
  private async assertAttachable(
    repo: DocumentRepo,
    paths: string[],
    logger: ProjectContextLogger,
  ): Promise<void> {
    if (paths.length === 0) {
      return;
    }

    const documents = (await this.findDocuments(repo, logger)) ?? [];

    for (const path of paths) {
      const refusal = findAttachRefusal(path, documents);

      if (refusal) {
        throw new BadRequestError(`"${path}" can't be attached: ${refusal}.`);
      }
    }
  }
}

function createOwnerNotFoundError(owner: AttachmentOwner): NotFoundError {
  return new NotFoundError(owner.kind === 'agent' ? 'Agent not found' : 'Skill not found');
}

function toLowerCaseIds(ids: string[]): string[] {
  return ids.map((id) => {
    return id.toLowerCase();
  });
}

function assertKnownTargets(
  attachments: WorkspaceAttachments,
  agentIds: string[],
  skillIds: string[],
): void {
  const knownIds = new Set(
    [...attachments.agents, ...attachments.skills].map((list) => {
      return list.id;
    }),
  );
  const isUnknown = [...agentIds, ...skillIds].some((id) => {
    return !knownIds.has(id);
  });

  if (isUnknown) {
    throw new NotFoundError('Agent or skill not found');
  }
}

/** True when one of these lists doesn't have the path yet. */
function lacksPath(
  lists: { id: string; paths: string[] }[],
  ids: string[],
  path: string,
): boolean {
  return lists.some((list) => {
    return ids.includes(list.id) && !list.paths.includes(path);
  });
}
