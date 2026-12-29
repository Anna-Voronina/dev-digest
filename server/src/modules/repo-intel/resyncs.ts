/**
 * The latest re-sync of each repository, in memory: the API is one process. The
 * `jobs` table can't give its state, because it says `failed` at the job's time
 * limit while the work goes on, and `running` forever after a restart.
 */
import type { RepoResync, ResyncFailureReason } from '@devdigest/shared';
import { RESYNC_JOIN_MS } from './constants.js';

/**
 * A re-sync that didn't work. It has no `code`, `status` or `cause`: the job
 * runner doesn't retry it, and nothing of the original error travels with it.
 */
export class ResyncFailedError extends Error {
  constructor(readonly reason: ResyncFailureReason) {
    super(`The re-sync failed: ${reason}`);
    this.name = 'ResyncFailedError';
  }
}

interface ResyncRecord {
  startedAt: number;
  id: Promise<string>;
  /** The same ID, once it is known. */
  knownId: string | null;
  state: RepoResync['state'];
  reason: ResyncFailureReason | null;
  isWorkStarted: boolean;
  /** Set when `enqueue` rejected, so that this re-sync never existed. */
  isRejected: boolean;
}

export class ResyncTracker {
  private readonly records = new Map<string, ResyncRecord>();

  /**
   * Joins the running re-sync, or starts one with `enqueue`. When `enqueue` rejects,
   * it rejects for every caller, and the re-sync from before is the latest again.
   */
  start(
    repoId: string,
    enqueue: () => Promise<{ id: string; done: Promise<void> }>,
    now: Date = new Date(),
  ): Promise<string> {
    // No `await` from here to `records.set`, or two requests could both start one.
    const latest = this.records.get(repoId);
    if (latest?.state === 'running' && now.getTime() - latest.startedAt <= RESYNC_JOIN_MS) {
      return latest.id;
    }

    const record: ResyncRecord = {
      startedAt: now.getTime(),
      // Replaced below, before anyone can read it.
      id: Promise.resolve(''),
      knownId: null,
      state: 'running',
      reason: null,
      isWorkStarted: false,
      isRejected: false,
    };

    record.id = enqueue().then(
      (job) => {
        record.knownId = job.id;
        job.done.catch(() => {
          // Once the work began, `done` also rejects at the time limit, so it says nothing.
          if (!record.isWorkStarted) {
            record.state = 'failed';
            record.reason = 'index_build_failed';
          }
        });

        return job.id;
      },
      (error: unknown) => {
        record.isRejected = true;
        if (this.records.get(repoId) === record) {
          if (latest && !latest.isRejected) {
            this.records.set(repoId, latest);
          } else {
            this.records.delete(repoId);
          }
        }
        throw error;
      },
    );
    this.records.set(repoId, record);

    return record.id;
  }

  /** Runs the work of one re-sync and records how it really ended, also after the job's time limit. */
  async run(repoId: string, jobId: string, work: () => Promise<unknown>): Promise<void> {
    const record = await this.findRecord(repoId, jobId);

    if (record) {
      record.isWorkStarted = true;
    }

    try {
      await work();
    } catch (error) {
      if (record) {
        record.state = 'failed';
        record.reason = error instanceof ResyncFailedError ? error.reason : 'index_build_failed';
      }
      throw error;
    }

    if (record) {
      record.state = 'done';
    }
  }

  /** The record of `jobId`, unless a newer re-sync replaced it; then its result is dropped. */
  private async findRecord(repoId: string, jobId: string): Promise<ResyncRecord | undefined> {
    const latest = this.records.get(repoId);
    if (!latest) return undefined;

    const latestId = await latest.id.catch(() => {
      return null;
    });
    // The newer one couldn't be started, so the one before it is back.
    if (latestId === null && this.records.get(repoId) !== latest) {
      return this.findRecord(repoId, jobId);
    }

    return latestId === jobId ? latest : undefined;
  }

  getLatest(repoId: string): RepoResync | null {
    const record = this.records.get(repoId);
    if (!record?.knownId) return null;

    return { id: record.knownId, state: record.state, reason: record.reason };
  }
}
