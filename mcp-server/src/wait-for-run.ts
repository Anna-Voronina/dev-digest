/** Reads a run until it stops running, the wait limit passes or the client stops the call. */
import { setTimeout as sleep } from 'node:timers/promises';
import { ApiError, type ApiClient } from './api-client.js';
import type { RunResult } from './api-schemas.js';
import { RUN_FAILED_READS_MAX } from './constants.js';
import { describeApiError, ToolError } from './tool-result.js';

export interface WaitTimes {
  intervalMs: number;
  limitMs: number;
}

export type WaitForRunOptions = WaitTimes & { signal: AbortSignal };

/**
 * Returns the run once it isn't running, or `null` when it is still running after the limit.
 * Every error names the run id, so nobody has to pay for a second review to get the result.
 */
export async function waitForRun(
  api: ApiClient,
  runId: string,
  { intervalMs, limitMs, signal }: WaitForRunOptions,
): Promise<RunResult | null> {
  const deadline = Date.now() + limitMs;
  let failedReads = 0;

  while (true) {
    throwIfStopped(signal, runId);

    try {
      const run = await api.getRun(runId, signal);

      if (run.status !== 'running') {
        return run;
      }

      failedReads = 0;
    } catch (error) {
      // A stopped call also ends the request, so this isn't a failed read.
      throwIfStopped(signal, runId);

      if (error instanceof ApiError && error.kind === 'not_found') {
        throw new ToolError(`Review run ${runId} was deleted in DevDigest, so there is no result. Ask the user before starting another review.`);
      }

      failedReads += 1;
      console.error(`wait for run ${runId}: ${error instanceof Error ? error.message : String(error)}`);

      if (failedReads >= RUN_FAILED_READS_MAX) {
        throw new ToolError(describeFailedReads(runId, error));
      }
    }

    const remainingMs = deadline - Date.now();

    if (remainingMs <= 0) {
      return null;
    }

    try {
      await sleep(Math.min(intervalMs, remainingMs), undefined, { signal });
    } catch (error) {
      throwIfStopped(signal, runId);

      throw error;
    }
  }
}

/** The client drops the answer to a call it stopped, so this mostly ends the loop quietly. */
function throwIfStopped(signal: AbortSignal, runId: string): void {
  if (signal.aborted) {
    throw new ToolError(
      `The wait was stopped. The review goes on in DevDigest and still costs money. Run id: ${runId}.`,
    );
  }
}

function describeFailedReads(runId: string, error: unknown): string {
  const reason = error instanceof ApiError ? ` ${describeApiError(error)}` : '';

  return `Couldn't read review run ${runId} ${RUN_FAILED_READS_MAX} times in a row. The review may still be going: call get_findings with this run id later.${reason}`;
}
