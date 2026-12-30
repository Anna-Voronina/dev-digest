/**
 * repo-intel pipeline — replacing a saved index. The index is marked `failed`
 * before the first old row is deleted, so a crash, a restart or a database error
 * at any later moment leaves a state that says so.
 */
import { INDEXER_VERSION } from '../constants.js';
import { buildIndexState } from '../helpers.js';
import { runningIndexBuilds, type RunningBuild } from '../index-builds.js';
import type { IndexState, SavedIndexValues } from '../types.js';

/** The repository method that saves the state of an index. */
interface IndexStateWriter {
  upsertIndexState(values: SavedIndexValues): Promise<void>;
}

/** The repository methods that the mark needs. */
interface IndexStateStore extends IndexStateWriter {
  tryGetIndexState(repoId: string, opts: { shouldThrow?: boolean }): Promise<IndexState | null>;
}

/**
 * Call this right before the first delete. An error goes to the caller, and then
 * nothing was deleted.
 */
export async function markIndexAsReplacing(
  repository: IndexStateStore,
  repoId: string,
  build: RunningBuild,
): Promise<void> {
  const previous = await repository.tryGetIndexState(repoId, { shouldThrow: true });

  // Memory first: a reader that sees the mark then also finds the state from before.
  runningIndexBuilds.keepState(repoId, previous);

  const mark: SavedIndexValues = {
    repoId,
    lastIndexedSha: '',
    indexerVersion: INDEXER_VERSION,
    status: 'failed',
    filesIndexed: 0,
    filesSkipped: 0,
    stats: {},
  };
  await repository.upsertIndexState(mark);

  build.noteMark(buildIndexState(mark, new Date()));
}

/** Save the result of a build that replaced the index. */
export async function saveBuiltIndex(
  repository: IndexStateWriter,
  values: SavedIndexValues,
): Promise<void> {
  await repository.upsertIndexState(values);
  runningIndexBuilds.replaceState(values.repoId, buildIndexState(values, new Date()));
}
