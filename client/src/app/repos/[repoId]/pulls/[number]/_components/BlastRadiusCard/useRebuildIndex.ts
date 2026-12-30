import { useInvalidateBlastRadius } from "@/domains/blast/queries";
import { useIsResyncingRepoIntel, useLastResyncError, useResyncRepoIntel } from "@/lib/hooks/repo-intel";

/** Rebuilds the repo's index, then reloads the maps. Every caller sees the same running rebuild. */
export function useRebuildIndex(repoId: string) {
  const reloadMap = useInvalidateBlastRadius();
  const resync = useResyncRepoIntel(repoId, { onRebuilt: reloadMap, onTimedOut: reloadMap });
  const isRebuilding = useIsResyncingRepoIntel(repoId);
  const rebuildError = useLastResyncError(repoId);

  const rebuild = () => {
    resync.mutate();
  };

  return { rebuild, isRebuilding, rebuildError };
}
