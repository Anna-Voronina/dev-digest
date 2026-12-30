import type { BlastRadiusResponse, GitHubClient, PrHistoryResponse } from '@devdigest/shared';
import { AppError, ExternalServiceError, NotFoundError } from '../../platform/errors.js';
import { buildBlastRadius, buildPriorPulls, selectHistoryPaths } from './helpers.js';
import type { BlastErrorLogger, BlastIndexReader, BlastLogger, BlastPrStore } from './ports.js';
import type { BlastPr } from './types.js';

export interface BlastServiceDeps {
  prStore: BlastPrStore;
  indexReader: BlastIndexReader;
  /** Rejects without a GitHub token. A function, because the token can change. */
  getGitHub: () => Promise<Pick<GitHubClient, 'findPullsTouchingFiles'>>;
}

export class BlastService {
  constructor(private deps: BlastServiceDeps) {}

  /** The blast radius of a PR's saved files, from the saved index. */
  async getBlastRadius(
    workspaceId: string,
    prId: string,
    logger: BlastLogger,
  ): Promise<BlastRadiusResponse> {
    const startedAt = Date.now();
    const pr = await this.loadPr(workspaceId, prId);
    const changedFiles = pr.files.map((file) => {
      return file.path;
    });
    const blast = await this.deps.indexReader.getBlastRadius(pr.repoId, changedFiles);
    const response = buildBlastRadius(blast, {
      filesCount: pr.filesCount,
      filesSaved: changedFiles.length,
    });

    logger.info(
      {
        prId,
        indexStatus: blast.indexStatus,
        indexedSha: blast.indexedSha,
        changedFiles: changedFiles.length,
        totals: response.totals,
        durationMs: Date.now() - startedAt,
      },
      'blast radius: read the saved index, nothing was parsed',
    );

    return response;
  }

  /** Merged PRs that changed the same files as this one, read from GitHub. */
  async getPriorPulls(
    workspaceId: string,
    prId: string,
    logger: BlastErrorLogger,
  ): Promise<PrHistoryResponse> {
    const pr = await this.loadPr(workspaceId, prId);
    const paths = selectHistoryPaths(pr.files);
    const github = await this.connectGitHub();
    let found;

    try {
      found = await github.findPullsTouchingFiles(pr.repo, pr.number, paths);
    } catch (error) {
      // The client gets only our own text, and nothing else logs an `AppError`.
      const reason = error instanceof Error ? error.message : undefined;
      // The GitHub client's own error has a summary made for the log. Any other cause can hold anything.
      const cause = error instanceof ExternalServiceError ? error.cause : undefined;
      logger.error({ prId, reason, cause }, 'blast radius: prior PRs failed');
      throw error;
    }

    return {
      history: buildPriorPulls(found, pr.number),
      files_checked: paths.length,
      files_total: Math.max(pr.filesCount, pr.files.length),
    };
  }

  private async loadPr(workspaceId: string, prId: string): Promise<BlastPr> {
    const pr = await this.deps.prStore.findPr(workspaceId, prId);

    if (!pr) {
      throw new NotFoundError('Pull request not found');
    }

    return pr;
  }

  private async connectGitHub(): ReturnType<BlastServiceDeps['getGitHub']> {
    try {
      return await this.deps.getGitHub();
    } catch {
      throw new AppError('github_unavailable', 'Connect a GitHub token to see prior PRs.', 400);
    }
  }
}
