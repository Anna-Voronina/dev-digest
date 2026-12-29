/**
 * The `clone` job over a fake repository and fake timers: how long it waits for
 * GitHub to name the default branch. The rest of the job is in
 * repos-clone-job.it.test.ts.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { MockGitClient } from '../src/adapters/mocks.js';
import { RepoService } from '../src/modules/repos/service.js';
import { INDEX_JOB_KIND } from '../src/modules/repo-intel/constants.js';
import type { Container } from '../src/platform/container.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('RepoService.runCloneJob', () => {
  it('stops waiting for the default branch after 10 seconds, saves the path and queues the index job', async () => {
    vi.useFakeTimers();
    const git = new MockGitClient();
    git.getDefaultBranch = () => {
      return new Promise<string>(() => {});
    };
    const enqueue = vi.fn(async () => {
      return { id: 'job-2', done: Promise.resolve() };
    });
    const logger = { error: vi.fn() };
    const updateClonePath = vi.fn(async () => {});
    const container = { git, db: {}, jobs: { enqueue } } as unknown as Container;
    const service = new RepoService(container, logger);
    (service as unknown as { repo: unknown }).repo = {
      checkWasCloned: async () => {
        return false;
      },
      updateClonePath,
      workspaceIdFor: async () => {
        return 'w1';
      },
    };

    const job = service.runCloneJob({ repoId: 'r1', owner: 'acme', name: 'app', url: 'unused' });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(updateClonePath).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await job;

    expect(updateClonePath).toHaveBeenCalledWith('r1', '/mock/clones/acme/app', undefined);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ repoId: 'r1', err: expect.any(Error) }),
      expect.any(String),
    );
    expect(enqueue).toHaveBeenCalledWith('w1', INDEX_JOB_KIND, expect.objectContaining({ repoId: 'r1' }));
  });
});
