/**
 * `ResyncTracker`: one running re-sync per repository, and how it really ended.
 * The current time is passed to `start`.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { ResyncFailedError, ResyncTracker } from '../src/modules/repo-intel/resyncs.js';
import { JobRunner } from '../src/platform/jobs.js';
import type { Db } from '../src/db/client.js';

afterEach(() => {
  vi.useRealTimers();
});

const START = new Date('2026-01-01T12:00:00Z');
const MINUTE = 60_000;

function atMillis(offset: number): Date {
  return new Date(START.getTime() + offset);
}

function createGate<T = void>() {
  let open: (value: T) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });

  return { promise, open, fail };
}

/** An `enqueue` whose job never says that it ended. */
function enqueueJob(id: string) {
  return vi.fn(async () => {
    return { id, done: new Promise<void>(() => {}) };
  });
}

describe('ResyncTracker: joining', () => {
  it('enqueues once for two requests in the same moment and gives both one ID', async () => {
    const tracker = new ResyncTracker();
    const enqueue = enqueueJob('job-1');

    const both = [tracker.start('r1', enqueue, START), tracker.start('r1', enqueue, START)];

    await expect(Promise.all(both)).resolves.toEqual(['job-1', 'job-1']);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('keeps repositories apart', async () => {
    const tracker = new ResyncTracker();
    await tracker.start('r1', enqueueJob('job-1'), START);

    await expect(tracker.start('r2', enqueueJob('job-2'), START)).resolves.toBe('job-2');
    expect(tracker.getLatest('r1')?.id).toBe('job-1');
  });

  it('joins at exactly 3 minutes and starts a new one just after', async () => {
    const tracker = new ResyncTracker();
    await tracker.start('r1', enqueueJob('job-1'), START);

    await expect(tracker.start('r1', enqueueJob('job-2'), atMillis(3 * MINUTE))).resolves.toBe('job-1');
    await expect(tracker.start('r1', enqueueJob('job-3'), atMillis(3 * MINUTE + 1))).resolves.toBe('job-3');
  });

  it('drops the late result of a re-sync that was replaced', async () => {
    const tracker = new ResyncTracker();
    await tracker.start('r1', enqueueJob('job-1'), START);
    const work = createGate();
    const run = tracker.run('r1', 'job-1', () => {
      return work.promise;
    });
    await tracker.start('r1', enqueueJob('job-2'), atMillis(4 * MINUTE));

    work.fail(new ResyncFailedError('download_failed'));
    await expect(run).rejects.toThrow(ResyncFailedError);

    expect(tracker.getLatest('r1')).toEqual({ id: 'job-2', state: 'running', reason: null });
  });

  it.each(['done', 'failed'] as const)('starts a new one after the last one is %s', async (ending) => {
    const tracker = new ResyncTracker();
    await tracker.start('r1', enqueueJob('job-1'), START);
    await tracker
      .run('r1', 'job-1', async () => {
        if (ending === 'failed') {
          throw new ResyncFailedError('not_cloned');
        }
      })
      .catch(() => {
        return undefined;
      });

    await expect(tracker.start('r1', enqueueJob('job-2'), atMillis(1))).resolves.toBe('job-2');
  });
});

describe('ResyncTracker: the latest re-sync', () => {
  it('knows none before the first, and none while its ID is unknown', async () => {
    const tracker = new ResyncTracker();
    const job = createGate<{ id: string; done: Promise<void> }>();
    expect(tracker.getLatest('r1')).toBeNull();

    const started = tracker.start('r1', () => {
      return job.promise;
    }, START);
    expect(tracker.getLatest('r1')).toBeNull();

    job.open({ id: 'job-1', done: new Promise(() => {}) });
    await started;
    expect(tracker.getLatest('r1')).toEqual({ id: 'job-1', state: 'running', reason: null });
  });

  it.each<[string, unknown, string]>([
    ['its own reason', new ResyncFailedError('download_failed'), 'download_failed'],
    ['`index_build_failed` for an unknown error', new Error('boom'), 'index_build_failed'],
  ])('is `failed` with %s', async (_name, thrown, reason) => {
    const tracker = new ResyncTracker();
    await tracker.start('r1', enqueueJob('job-1'), START);

    const run = tracker.run('r1', 'job-1', async () => {
      throw thrown;
    });

    await expect(run).rejects.toBe(thrown);
    expect(tracker.getLatest('r1')).toEqual({ id: 'job-1', state: 'failed', reason });
  });

  it('is `failed` with `index_build_failed` when the job ends before the work began', async () => {
    const tracker = new ResyncTracker();
    const done = createGate();
    await tracker.start(
      'r1',
      async () => {
        return { id: 'job-1', done: done.promise };
      },
      START,
    );

    done.fail(new Error('connection lost'));

    await vi.waitFor(() => {
      expect(tracker.getLatest('r1')).toEqual({ id: 'job-1', state: 'failed', reason: 'index_build_failed' });
    });
  });
});

describe('ResyncTracker: a request that cannot be started', () => {
  it('rejects for both callers, and the next one works', async () => {
    const tracker = new ResyncTracker();
    const job = createGate<{ id: string; done: Promise<void> }>();
    const enqueue = () => {
      return job.promise;
    };
    const both = [tracker.start('r1', enqueue, START), tracker.start('r1', enqueue, START)];

    job.fail(new Error('no handler'));

    await expect(both[0]).rejects.toThrow('no handler');
    await expect(both[1]).rejects.toThrow('no handler');
    expect(tracker.getLatest('r1')).toBeNull();
    await expect(tracker.start('r1', enqueueJob('job-1'), START)).resolves.toBe('job-1');
  });

  it.each(['before', 'while', 'after'] as const)(
    'makes the one before it the latest again, also when its work began %s the new one was pending',
    async (moment) => {
      const tracker = new ResyncTracker();
      await tracker.start('r1', enqueueJob('job-1'), START);
      const work = createGate();
      let run: Promise<void> | undefined;
      const startWork = () => {
        run = tracker.run('r1', 'job-1', () => {
          return work.promise;
        });
      };
      if (moment === 'before') {
        startWork();
      }
      const job = createGate<{ id: string; done: Promise<void> }>();
      const second = tracker.start('r1', () => {
        return job.promise;
      }, atMillis(4 * MINUTE));
      if (moment === 'while') {
        startWork();
      }

      job.fail(new Error('no handler'));
      await expect(second).rejects.toThrow('no handler');
      if (moment === 'after') {
        startWork();
      }

      expect(tracker.getLatest('r1')).toEqual({ id: 'job-1', state: 'running', reason: null });
      work.open();
      await run;
      expect(tracker.getLatest('r1')).toEqual({ id: 'job-1', state: 'done', reason: null });
    },
  );
});

describe('ResyncTracker with the job runner', () => {
  /** Only what `JobRunner` writes to the `jobs` table. */
  function createJobsTable() {
    const saved: Record<string, unknown>[] = [];
    const db = {
      insert: () => {
        return {
          values: () => {
            return {
              returning: async () => {
                return [{ id: 'job-1' }];
              },
            };
          },
        };
      },
      update: () => {
        return {
          set: (values: Record<string, unknown>) => {
            return {
              where: async () => {
                saved.push(values);
              },
            };
          },
        };
      },
    };

    return { db: db as unknown as Db, saved };
  }

  it('stays `running` past the job time limit, and then reports the late failure', async () => {
    vi.useFakeTimers();
    const table = createJobsTable();
    const jobs = new JobRunner(table.db, { timeoutMs: 1_000 });
    const tracker = new ResyncTracker();
    const work = createGate();
    jobs.register('resync', async (_payload, { jobId }) => {
      await tracker.run('r1', jobId, () => {
        return work.promise;
      });
    });
    await tracker.start('r1', () => {
      return jobs.enqueue('w1', 'resync', {});
    }, START);

    await vi.advanceTimersByTimeAsync(1_001);

    expect(table.saved).toContainEqual(expect.objectContaining({ status: 'failed' }));
    expect(tracker.getLatest('r1')).toEqual({ id: 'job-1', state: 'running', reason: null });

    work.fail(new ResyncFailedError('download_failed'));
    await vi.advanceTimersByTimeAsync(0);

    expect(tracker.getLatest('r1')).toEqual({ id: 'job-1', state: 'failed', reason: 'download_failed' });
  });

  it('runs a failing re-sync once, without a retry', async () => {
    const table = createJobsTable();
    const jobs = new JobRunner(table.db);
    const tracker = new ResyncTracker();
    const work = vi.fn(async () => {
      throw new ResyncFailedError('download_failed');
    });
    jobs.register('resync', async (_payload, { jobId }) => {
      await tracker.run('r1', jobId, work);
    });

    await tracker.start('r1', () => {
      return jobs.enqueue('w1', 'resync', {});
    }, START);
    await jobs.onIdle();

    expect(work).toHaveBeenCalledTimes(1);
    expect(table.saved.at(-1)).toMatchObject({ status: 'failed' });
  });
});
