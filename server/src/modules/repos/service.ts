import type { Container } from '../../platform/container.js';
import { type Repo, type RepoRef } from '@devdigest/shared';
import { AppError, NotFoundError } from '../../platform/errors.js';
import { RepoRepository } from './repository.js';
import { parseRepoUrl, canonicalCloneUrl, isValidRepoRef, toRepoDto } from './helpers.js';
import { CLONE_JOB_KIND, CLONE_DEPTH, DEFAULT_BRANCH_TIMEOUT_MS } from './constants.js';
import { INDEX_JOB_KIND } from '../repo-intel/constants.js';
import { withTimeout } from '../../platform/resilience.js';

/**
 * F1 — repos service. Business logic for the Repositories feature:
 *   - add / list / refresh / remove
 *   - the asynchronous `clone` job (real `git clone` via the GitClient adapter)
 *
 * No HTTP and no raw SQL live here — persistence goes through RepoRepository,
 * pure transforms through helpers.ts, literals through constants.ts.
 */

/** Payload enqueued for (and consumed by) the `clone` job. */
export interface CloneJobPayload {
  repoId: string;
  owner: string;
  name: string;
  url: string;
}

/** Where the clone job logs an error that doesn't fail it. */
export interface CloneJobLogger {
  error(details: object, message: string): void;
}

export class RepoService {
  private repo: RepoRepository;

  constructor(
    private container: Container,
    private logger?: CloneJobLogger,
  ) {
    this.repo = new RepoRepository(container.db);
  }

  /**
   * Register the `clone` job handler once. Authenticates the clone with the
   * stored GitHub PAT (so private repos work), clones via the GitClient adapter,
   * then persists the resulting path + last_polled_at, after a first clone also
   * the default branch.
   */
  registerCloneJobHandler(): void {
    this.container.jobs.register(CLONE_JOB_KIND, async (payload) => {
      await this.runCloneJob(payload as CloneJobPayload);
    });
  }

  async runCloneJob(payload: CloneJobPayload): Promise<void> {
    const { repoId, owner, name } = payload;
    // Never clone `payload.url`: jobs persist in the DB, and rows enqueued
    // earlier may carry an arbitrary user-supplied URL. Rebuild it from the
    // validated owner/name instead. Auth is the GitClient adapter's concern —
    // the token is never embedded in the URL (it would land in .git/config).
    if (!isValidRepoRef(owner, name)) {
      throw new AppError('invalid_repo_url', `Refusing to clone invalid repo '${owner}/${name}'`, 400);
    }
    // A later clone job (the refresh button) leaves the saved branch alone.
    const wasCloned = await this.repo.checkWasCloned(repoId);
    const { path } = await this.container.git.clone({ owner, name }, canonicalCloneUrl(owner, name), {
      depth: CLONE_DEPTH,
    });
    const defaultBranch = wasCloned
      ? undefined
      : await this.findDefaultBranch(repoId, { owner, name });
    // One update: a re-sync needs the path, so it can't come in between.
    await this.repo.updateClonePath(repoId, path, defaultBranch);

    // T2.2 — kick off the indexer in the background. ENQUEUE (not call) so the
    // clone job closes immediately and the (heavier) index runs as its own
    // job under JobRunner's timeout/retry. If the handler isn't registered
    // (e.g. repo-intel disabled at module wiring), enqueue() throws — log and
    // continue so the clone result is preserved either way.
    const workspaceId = await this.repo.workspaceIdFor(repoId);
    if (workspaceId) {
      try {
        await this.container.jobs.enqueue(workspaceId, INDEX_JOB_KIND, {
          repoId,
          owner,
          name,
        });
      } catch {
        // No handler registered or transient enqueue failure — clone has
        // already succeeded, so we don't fail the job for an index-followup
        // miss. The user can hit POST /repos/:id/reindex to retry.
      }
    }
  }

  /**
   * The default branch that GitHub names, or `undefined`: the clone has worked,
   * so this can't fail its job. The next re-sync saves the name then.
   */
  private async findDefaultBranch(repoId: string, ref: RepoRef): Promise<string | undefined> {
    try {
      // Bounded, because the clone path is saved only after this.
      return await withTimeout(this.container.git.getDefaultBranch(ref), DEFAULT_BRANCH_TIMEOUT_MS);
    } catch (error) {
      this.logger?.error({ err: error, repoId }, "repos: the default branch couldn't be found");
      return undefined;
    }
  }

  /**
   * Add a repo: parse the URL, dedupe within the workspace, persist, and enqueue
   * the real clone (non-blocking). `created` is false when the repo already
   * existed (the caller returns 200 instead of 201).
   */
  async add(
    workspaceId: string,
    userId: string,
    url: string,
  ): Promise<{ repo: Repo; created: boolean }> {
    const { owner, name, cloneUrl } = parseRepoUrl(url);
    const fullName = `${owner}/${name}`;

    const existing = await this.repo.findByFullName(workspaceId, fullName);
    if (existing) return { repo: toRepoDto(existing), created: false };

    const row = await this.repo.insert({ workspaceId, owner, name, fullName, createdBy: userId });
    await this.container.jobs.enqueue(workspaceId, CLONE_JOB_KIND, {
      repoId: row.id,
      owner,
      name,
      url: cloneUrl,
    } satisfies CloneJobPayload);

    return { repo: toRepoDto(row), created: true };
  }

  async list(workspaceId: string): Promise<Repo[]> {
    const rows = await this.repo.list(workspaceId);
    return rows.map(toRepoDto);
  }

  /**
   * Re-fetch the clone for an existing repo. Enqueues only a fresh `clone` job, which
   * enqueues the index build itself: two builds at once could disturb each other.
   */
  async refresh(workspaceId: string, id: string): Promise<{ status: 'refreshing' }> {
    const repo = await this.repo.getById(workspaceId, id);
    if (!repo) throw new NotFoundError('Repo not found');
    await this.container.jobs.enqueue(workspaceId, CLONE_JOB_KIND, {
      repoId: repo.id,
      owner: repo.owner,
      name: repo.name,
      url: canonicalCloneUrl(repo.owner, repo.name),
    } satisfies CloneJobPayload);
    return { status: 'refreshing' };
  }

  async remove(workspaceId: string, id: string): Promise<void> {
    const ok = await this.repo.remove(workspaceId, id);
    if (!ok) throw new NotFoundError('Repo not found');
  }
}
