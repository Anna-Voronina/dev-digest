import type { RunReview, RunState } from './types.js';

/** Reads a run and the review it saved. */
export interface RunResultReader {
  getRunState(workspaceId: string, runId: string): Promise<RunState | undefined>;
  getRunReview(workspaceId: string, runId: string): Promise<RunReview | undefined>;
}
