import { describe, it, expect, vi } from 'vitest';
import { RunResultService } from '../src/modules/reviews/run-result/service.js';
import type { RunResultReader } from '../src/modules/reviews/run-result/ports.js';
import type { RunReview, RunState } from '../src/modules/reviews/run-result/types.js';
import { NotFoundError } from '../src/platform/errors.js';

const REVIEW: RunReview = { verdict: 'approve', summary: 'Fine.', score: 100, findings: [] };

function createState(status: string): RunState {
  return { run_id: 'run-1', agent_name: 'Security Reviewer', status };
}

/** The review exists in every case, so only the service decides whether it is returned. */
function createReader(state: RunState | undefined, review: RunReview | undefined = REVIEW) {
  return {
    getRunState: vi.fn<RunResultReader['getRunState']>(async () => {
      return state;
    }),
    getRunReview: vi.fn<RunResultReader['getRunReview']>(async () => {
      return review;
    }),
  };
}

describe('RunResultService', () => {
  it('throws NotFoundError for an unknown run and reads no review', async () => {
    const reader = createReader(undefined);

    await expect(new RunResultService({ reader }).getRunResult('ws-1', 'run-1')).rejects.toThrow(
      NotFoundError,
    );
    expect(reader.getRunState).toHaveBeenCalledWith('ws-1', 'run-1');
    expect(reader.getRunReview).not.toHaveBeenCalled();
  });

  it.each(['running', 'failed', 'cancelled'])('returns no review for a %s run, without reading it', async (status) => {
    const reader = createReader(createState(status));

    const result = await new RunResultService({ reader }).getRunResult('ws-1', 'run-1');

    expect(result).toEqual({ ...createState(status), review: null });
    expect(reader.getRunReview).not.toHaveBeenCalled();
  });

  it('returns the review of a done run, read in the same workspace', async () => {
    const reader = createReader(createState('done'));

    const result = await new RunResultService({ reader }).getRunResult('ws-1', 'run-1');

    expect(result).toEqual({ ...createState('done'), review: REVIEW });
    expect(reader.getRunReview).toHaveBeenCalledWith('ws-1', 'run-1');
  });

  it('returns no review for a done run whose review was deleted', async () => {
    const reader = createReader(createState('done'));
    reader.getRunReview.mockResolvedValue(undefined);

    const result = await new RunResultService({ reader }).getRunResult('ws-1', 'run-1');

    expect(result.review).toBeNull();
  });
});
