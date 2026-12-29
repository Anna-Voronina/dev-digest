import { useInvalidateBlastRadius } from "@/domains/blast/queries";
import type { IRebuildIndex } from "@/domains/blast/types";
import { SILENT_RELOAD_OPTIONS } from "@/lib/mutation-errors";
import {
  RebuildFailedError,
  useIsResyncingRepoIntel,
  useLastResyncError,
  useResyncRepoIntel,
} from "@/lib/hooks/repo-intel";

/**
 * Rebuilds the repo's index, then reloads the maps. Every caller sees the same running rebuild.
 * A failed rebuild's error stays while the component that called `rebuild` is mounted, so call
 * this where it stays mounted as long as the error has to show.
 */
export function useRebuildIndex(repoId: string): IRebuildIndex {
  const reloadMap = useInvalidateBlastRadius();
  // Only a failed index build changes the map: it can leave the index damaged. A failed reload
  // shows its toast, because the old map stays on screen and nothing else says it may be wrong.
  const reloadAfterFailure = async (error: Error) => {
    if (error instanceof RebuildFailedError && error.reason === "index_build_failed") {
      await reloadMap();
    }
  };
  const resync = useResyncRepoIntel(repoId, {
    onRebuilt: reloadMap,
    // The alert says that the rebuild took too long, so a failed reload adds no toast.
    onTimedOut: () => {
      return reloadMap(SILENT_RELOAD_OPTIONS);
    },
    onFailed: reloadAfterFailure,
  });
  const isRebuilding = useIsResyncingRepoIntel(repoId);
  const rebuildError = useLastResyncError(repoId);

  const rebuild = () => {
    resync.mutate();
  };

  return { rebuild, isRebuilding, rebuildError };
}
