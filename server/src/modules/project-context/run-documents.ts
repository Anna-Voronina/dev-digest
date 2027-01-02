import type { LocalDocumentReader } from '@devdigest/shared';
import { countDocumentTokens, findDocumentProblem } from './helpers.js';
import type { AgentAttachmentReader } from './ports.js';
import type { AgentRunAttachments, RunDocument, RunDocuments } from './types.js';

export interface RunDocumentsServiceDeps {
  store: AgentAttachmentReader;
  documentReader: LocalDocumentReader;
}

/** Where a path of the prompt came from. */
type DocumentOriginType = Pick<RunDocument, 'fromAgent' | 'skillNames'>;

/** The documents of review runs and of the PR brief, read from the repository's local copy. */
export class RunDocumentsService {
  constructor(private deps: RunDocumentsServiceDeps) {}

  /**
   * The agent's own documents first, then those of its active skills. Each path is read
   * once and listed at its first place, as sent or as skipped with the reason.
   */
  async loadRunDocuments(
    workspaceId: string,
    agentId: string,
    repo: { id: string; clonePath: string | null },
  ): Promise<RunDocuments> {
    const attachments = await this.deps.store.listAgentAttachments(workspaceId, repo.id, agentId);

    return this.readDocuments(collectOrigins(attachments), repo);
  }

  /**
   * The documents of all switched-on agents and their active skills, agent by agent. Each path
   * is read once, at its first place.
   */
  async loadEnabledAgentsDocuments(
    workspaceId: string,
    repo: { id: string; clonePath: string | null },
  ): Promise<RunDocuments> {
    const agentIds = await this.deps.store.listEnabledAgentIds(workspaceId);
    const attachmentLists = await Promise.all(
      agentIds.map((agentId) => {
        return this.deps.store.listAgentAttachments(workspaceId, repo.id, agentId);
      }),
    );

    return this.readDocuments(mergeOrigins(attachmentLists.map(collectOrigins)), repo);
  }

  private async readDocuments(
    origins: Map<string, DocumentOriginType>,
    repo: { clonePath: string | null },
  ): Promise<RunDocuments> {
    const documents: RunDocuments = { sent: [], skipped: [] };

    for (const [path, origin] of origins) {
      const document = repo.clonePath
        ? await this.deps.documentReader.readDocument(repo.clonePath, path)
        : null;

      if (!document) {
        documents.skipped.push({ path, reason: 'missing' });
        continue;
      }

      const problem = findDocumentProblem(document);

      // Only a file over the limit has no text.
      if (problem !== null || document.text === null) {
        documents.skipped.push({ path, reason: problem ?? 'too_large' });
        continue;
      }

      documents.sent.push({
        path,
        text: document.text,
        tokens: countDocumentTokens(document),
        ...origin,
      });
    }

    return documents;
  }
}

/** Every attached path once, in prompt order, with all the places it comes from. */
function collectOrigins({ paths, skills }: AgentRunAttachments): Map<string, DocumentOriginType> {
  const origins = new Map<string, DocumentOriginType>();

  for (const path of paths) {
    origins.set(path, { fromAgent: true, skillNames: [] });
  }

  for (const skill of skills) {
    for (const path of skill.paths) {
      const origin = origins.get(path) ?? { fromAgent: false, skillNames: [] };
      origin.skillNames.push(skill.name);
      origins.set(path, origin);
    }
  }

  return origins;
}

/** The paths of several agents in one list, each at its first place. */
function mergeOrigins(
  originsByAgent: Map<string, DocumentOriginType>[],
): Map<string, DocumentOriginType> {
  const merged = new Map<string, DocumentOriginType>();

  for (const origins of originsByAgent) {
    for (const [path, origin] of origins) {
      const first = merged.get(path);

      merged.set(path, {
        fromAgent: origin.fromAgent || (first?.fromAgent ?? false),
        skillNames: [...new Set([...(first?.skillNames ?? []), ...origin.skillNames])],
      });
    }
  }

  return merged;
}
