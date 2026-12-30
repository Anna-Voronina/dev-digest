import { useCallback, useState } from "react";
import { queryOptions, useQuery, useQueryClient, type InvalidateOptions } from "@tanstack/react-query";
import type { BlastRadiusResponse } from "@devdigest/shared";
import { SHOWS_OWN_ERROR_META } from "@/lib/mutation-errors";
import { fetchBlastRadius, fetchPrHistory } from "./service";

/** The prior PRs come from GitHub and change rarely. */
const PR_HISTORY_STALE_MS = 5 * 60_000;

/** The shared start of every map's key. */
const BLAST_RADIUS_KEY_START = "blast";

/**
 * The key carries what changes the map: `headSha` and the PR's paths. The paths can
 * change under the same head commit, for example with another base branch.
 */
export function getBlastRadiusQueryOptions(prId: string | null, headSha: string, paths: string[]) {
  return queryOptions({
    // Sorted, so that the files' order doesn't matter.
    queryKey: [BLAST_RADIUS_KEY_START, prId, headSha, [...paths].sort()],
    queryFn: () => {
      return fetchBlastRadius(prId as string);
    },
    enabled: Boolean(prId),
  });
}

/**
 * `blast` is the last map of this PR that arrived: it stays while the map of a new commit
 * or other files loads, and when that fails. `mapQuery` is about the current map only.
 * Another PR's map never shows.
 */
export function useBlastRadius(prId: string | null, headSha: string, paths: string[]) {
  const mapQuery = useQuery(getBlastRadiusQueryOptions(prId, headSha, paths));
  const [lastMap, setLastMap] = useState<{ prId: string | null; blast: BlastRadiusResponse } | null>(null);

  // Set during the render, so there is no frame without the map.
  if (mapQuery.data && mapQuery.data !== lastMap?.blast) {
    setLastMap({ prId, blast: mapQuery.data });
  }

  const lastBlast = lastMap?.prId === prId ? lastMap.blast : undefined;

  return { mapQuery, blast: mapQuery.data ?? lastBlast };
}

/**
 * Reloads every loaded map, for example after the index was rebuilt: the user may be on
 * another PR by then. The key has no repo id, so other repositories' maps reload too.
 */
export function useInvalidateBlastRadius(): (options?: InvalidateOptions) => Promise<void> {
  const queryClient = useQueryClient();

  return useCallback(
    (options?: InvalidateOptions) => {
      return queryClient.invalidateQueries({ queryKey: [BLAST_RADIUS_KEY_START] }, options);
    },
    [queryClient],
  );
}

/** The key carries `headSha` and the PR's paths, as the map's key does. */
export function getPrHistoryQueryOptions(prId: string | null, headSha: string, paths: string[]) {
  return queryOptions({
    queryKey: ["pr-history", prId, headSha, [...paths].sort()],
    queryFn: () => {
      return fetchPrHistory(prId as string);
    },
    enabled: Boolean(prId),
    staleTime: PR_HISTORY_STALE_MS,
    // The block shows its own error, and a toast would show it even while the block is closed.
    meta: SHOWS_OWN_ERROR_META,
  });
}

export function usePrHistory(prId: string | null, headSha: string, paths: string[]) {
  return useQuery(getPrHistoryQueryOptions(prId, headSha, paths));
}
