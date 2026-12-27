import { NotFoundError } from '../../../platform/errors.js';
import type { RunResultReader } from './ports.js';
import type { RunResult } from './types.js';

export interface RunResultServiceDeps {
  reader: RunResultReader;
}

/** A run's status by its id, and its review once it is done. It only reads. */
export class RunResultService {
  constructor(private deps: RunResultServiceDeps) {}

  async getRunResult(workspaceId: string, runId: string): Promise<RunResult> {
    const run = await this.deps.reader.getRunState(workspaceId, runId);
    if (!run) {
      throw new NotFoundError('Run not found');
    }

    // The review is saved before the run is done, so an unfinished result could be read.
    if (run.status !== 'done') {
      return { ...run, review: null };
    }

    const review = await this.deps.reader.getRunReview(workspaceId, runId);

    return { ...run, review: review ?? null };
  }
}
