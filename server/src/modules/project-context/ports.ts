import type {
  AgentRunAttachments,
  AttachmentOwner,
  DocumentChange,
  DocumentRepo,
  WorkspaceAttachments,
} from './types.js';

/** The saved attachments. Everything is limited to the workspace. */
export interface AttachmentStore {
  findRepo(workspaceId: string, repoId: string): Promise<DocumentRepo | undefined>;
  listAttachments(workspaceId: string, repoId: string): Promise<WorkspaceAttachments>;
  /**
   * Replaces the whole list; order = array index. The repository must be one of the workspace.
   * False, with nothing changed, when the agent or skill isn't.
   */
  replaceAttachments(
    workspaceId: string,
    repoId: string,
    owner: AttachmentOwner,
    paths: string[],
  ): Promise<boolean>;
  /**
   * Attaches one document as the last of each list, and detaches it, all or nothing.
   * The repository must be one of the workspace.
   * False, with nothing changed, when any agent or skill isn't.
   */
  changeAttachments(workspaceId: string, repoId: string, change: DocumentChange): Promise<boolean>;
}

/** The attachments a review run reads. */
export interface AgentAttachmentReader {
  /** The switched-on agents of the workspace, by name, then id. */
  listEnabledAgentIds(workspaceId: string): Promise<string[]>;
  /** Empty lists when the workspace has no such agent. */
  listAgentAttachments(
    workspaceId: string,
    repoId: string,
    agentId: string,
  ): Promise<AgentRunAttachments>;
}

/** Reads the commit of a local copy. Rejects when there is none to read. */
export interface HeadCommitReader {
  currentHead(repo: { owner: string; name: string }): Promise<string>;
}

export interface ProjectContextLogger {
  warn(details: object, message: string): void;
}
