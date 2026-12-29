import { useInvalidateBlastRadius } from "@/domains/blast/queries";
import {
  RebuildFailedError,
  useIsResyncingRepoIntel,
  useLastResyncError,
  useResyncRepoIntel,
} from "@/lib/hooks/repo-intel";

/** Rebuilds the repo's index, then reloads the maps. Every caller sees the same running rebuild. */
export function useRebuildIndex(repoId: string) {
  const reloadMap = useInvalidateBlastRadius();
  // Only a failed index build changes the map: it can leave the index damaged.
  const reloadAfterFailure = async (error: Error) => {
    if (error instanceof RebuildFailedError && error.reason === "index_build_failed") {
      await reloadMap();
    }
  };
  const resync = useResyncRepoIntel(repoId, {
    onRebuilt: reloadMap,
    onTimedOut: reloadMap,
    onFailed: reloadAfterFailure,
  });
  const isRebuilding = useIsResyncingRepoIntel(repoId);
  const rebuildError = useLastResyncError(repoId);

  const rebuild = () => {
    resync.mutate();
  };

  return { rebuild, isRebuilding, rebuildError };
}
