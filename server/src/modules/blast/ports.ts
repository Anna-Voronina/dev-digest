import type { BlastPr, IndexBlast } from './types.js';

/** The PR a blast radius is made for. Scoped by workspace. */
export interface BlastPrStore {
  findPr(workspaceId: string, prId: string): Promise<BlastPr | undefined>;
}

/** Reads callers, endpoints and cron jobs from the saved index. It checks no workspace. */
export interface BlastIndexReader {
  getBlastRadius(repoId: string, changedFiles: string[]): Promise<IndexBlast>;
}

export interface BlastLogger {
  info(details: object, message: string): void;
}

export interface BlastErrorLogger {
  error(details: object, message: string): void;
}
