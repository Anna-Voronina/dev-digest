/**
 * `RunningIndexBuilds`: what readers get while a build replaces an index.
 */
import { describe, it, expect } from 'vitest';
import { RunningIndexBuilds, type RunningBuild } from '../src/modules/repo-intel/index-builds.js';
import type { IndexState } from '../src/modules/repo-intel/types.js';

function createState(status: IndexState['status'], lastIndexedSha: string): IndexState {
  return {
    repoId: 'r1',
    status,
    lastIndexedSha,
    filesIndexed: 1,
    filesSkipped: 0,
    durationMs: 1,
    indexerVersion: 1,
    updatedAt: new Date(0),
  };
}

const BEFORE = createState('full', 'sha-before');
const MARKED = createState('failed', '');
const AFTER = createState('full', 'sha-after');

/** A build that runs until the test ends it. */
function startBuild(builds: RunningIndexBuilds) {
  let succeed: () => void = () => {};
  let fail: (error: Error) => void = () => {};
  let running: RunningBuild | undefined;
  const done = builds.run('r1', (build) => {
    running = build;

    return new Promise<void>((resolve, reject) => {
      succeed = resolve;
      fail = reject;
    });
  });

  return {
    markIndex: () => {
      builds.keepState('r1', BEFORE);
      running!.noteMark(MARKED);
    },
    succeed: async () => {
      succeed();
      await done;
    },
    fail: async () => {
      fail(new Error('broken'));
      await expect(done).rejects.toThrow('broken');
    },
  };
}

describe('RunningIndexBuilds', () => {
  it.each(['succeed', 'fail'] as const)('keeps nothing after the build did `%s`', async (ending) => {
    const builds = new RunningIndexBuilds();
    const build = startBuild(builds);
    build.markIndex();
    expect(builds.findState('r1')).toEqual(BEFORE);
    expect(builds.findState('r2')).toBeUndefined();

    await build[ending]();

    expect(builds.findState('r1')).toBeUndefined();
  });

  it('keeps the first state until the last of two builds ends', async () => {
    const builds = new RunningIndexBuilds();
    const first = startBuild(builds);
    const second = startBuild(builds);
    first.markIndex();
    // The second one saw the mark of the first one.
    builds.keepState('r1', MARKED);
    expect(builds.findState('r1')).toEqual(BEFORE);

    await first.succeed();
    expect(builds.findState('r1')).toEqual(BEFORE);

    await second.succeed();
    expect(builds.findState('r1')).toBeUndefined();
  });

  it('keeps "no index before" apart from "nothing kept"', async () => {
    const builds = new RunningIndexBuilds();
    const build = startBuild(builds);

    builds.keepState('r1', null);

    expect(builds.findState('r1')).toBeNull();
    await build.succeed();
  });

  it('shows the mark at once when a build fails after it, also while another one runs', async () => {
    const builds = new RunningIndexBuilds();
    const failing = startBuild(builds);
    const other = startBuild(builds);
    failing.markIndex();

    await failing.fail();

    expect(builds.findState('r1')).toEqual(MARKED);

    // A later success of the other one shows its new state.
    builds.replaceState('r1', AFTER);
    expect(builds.findState('r1')).toEqual(AFTER);
    await other.succeed();
  });

  it('keeps the state from before when a build fails before its mark', async () => {
    const builds = new RunningIndexBuilds();
    const failing = startBuild(builds);
    const other = startBuild(builds);
    other.markIndex();

    await failing.fail();

    expect(builds.findState('r1')).toEqual(BEFORE);
    await other.succeed();
  });

  it('replaces nothing without a kept state', () => {
    const builds = new RunningIndexBuilds();

    builds.replaceState('r1', AFTER);

    expect(builds.findState('r1')).toBeUndefined();
  });
});
