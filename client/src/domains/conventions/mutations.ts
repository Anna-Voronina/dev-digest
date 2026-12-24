import { useIsMutating, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { SHOWS_OWN_ERROR_META } from "@/lib/mutation-errors";
import { getConventionsQueryOptions } from "./queries";
import { extractConventions, updateConvention } from "./service";
import { replaceConvention } from "./utils";

function getExtractMutationKey(repoId: string) {
  return ["extract-conventions", repoId] as const;
}

/** Scans the repo and puts the new list in the cache, also if the user left the page meanwhile. */
export function useExtractConventions(repoId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: getExtractMutationKey(repoId),
    // The page shows a failed scan in a panel, so no toast as well.
    meta: SHOWS_OWN_ERROR_META,
    mutationFn: () => {
      return extractConventions(repoId);
    },
    onSuccess: async (overview) => {
      const { queryKey } = getConventionsQueryOptions(repoId);

      // A list request started before the scan ended would overwrite the new result.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, overview);
    },
    // The scan may have finished although its answer got lost.
    onError: () => {
      return queryClient.invalidateQueries({ queryKey: getConventionsQueryOptions(repoId).queryKey });
    },
  });
}

/** True while this repo is being scanned, also after leaving the page and coming back. */
export function useIsExtractingConventions(repoId: string): boolean {
  return useIsMutating({ mutationKey: getExtractMutationKey(repoId) }) > 0;
}

/**
 * The error of this repo's latest scan, or null when it succeeded or is running.
 * Read from the mutation cache, so it survives leaving the page and coming back.
 */
export function useLastExtractionError(repoId: string): Error | null {
  const scans = useMutationState({
    filters: { mutationKey: getExtractMutationKey(repoId) },
    select: (mutation) => {
      return mutation.state;
    },
  });
  const latestScan = scans.at(-1);

  return latestScan?.status === "error" ? latestScan.error : null;
}

/** Saves a new rule text or a decision, and updates that one convention in the cached list. */
export function useUpdateConvention(repoId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: updateConvention,
    onSuccess: async (updatedConvention) => {
      const { queryKey } = getConventionsQueryOptions(repoId);

      // A list request started before this change would bring the old value back.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, (overview) => {
        return overview && replaceConvention(overview, updatedConvention);
      });
    },
    // A scan started elsewhere may have replaced this convention: load the current list.
    onError: () => {
      return queryClient.invalidateQueries({ queryKey: getConventionsQueryOptions(repoId).queryKey });
    },
  });
}
