import { useIsMutating, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { isGeneratedAfter } from "@/domains/shared/utils";
import { SHOWS_OWN_ERROR_META } from "@/lib/mutation-errors";
import { getPrIntentQueryOptions } from "./queries";
import { generatePrIntent } from "./service";

function getGenerateMutationKey(prId: string | null) {
  return ["generate-pr-intent", prId] as const;
}

interface IUseGeneratePrIntentOptions {
  /** Called after a new intent is in the cache. The server also refreshed the PR by then. */
  onGenerated?: () => void;
}

/**
 * Returns a function that generates the PR's intent and puts it in the cache,
 * also if the user left the page meanwhile. It does nothing while one is running.
 */
export function useGeneratePrIntent(prId: string | null, { onGenerated }: IUseGeneratePrIntentOptions = {}) {
  const queryClient = useQueryClient();
  const mutationKey = getGenerateMutationKey(prId);
  const { mutate } = useMutation({
    mutationKey,
    // The card shows a failed generation itself, so no toast as well.
    meta: SHOWS_OWN_ERROR_META,
    mutationFn: () => {
      return generatePrIntent(prId as string);
    },
    onSuccess: async (state) => {
      const { queryKey } = getPrIntentQueryOptions(prId);

      // A request started before the generation ended would overwrite the new intent.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, state);
      onGenerated?.();
    },
    // The intent may have been saved although its answer got lost.
    onError: () => {
      return queryClient.invalidateQueries({ queryKey: getPrIntentQueryOptions(prId).queryKey });
    },
  });

  return () => {
    // Asked of the cache, because a second click can come before the button is disabled.
    if (!prId || queryClient.isMutating({ mutationKey }) > 0) {
      return;
    }

    mutate();
  };
}

/** True while this PR's intent is being generated from this page, also after coming back to it. */
export function useIsGeneratingPrIntent(prId: string | null): boolean {
  return useIsMutating({ mutationKey: getGenerateMutationKey(prId) }) > 0;
}

/**
 * The error of this PR's latest generation, or null when it succeeded or is running,
 * or when an intent was generated after it started, for example by a review.
 * Read from the mutation cache, so it survives leaving the page and coming back.
 */
export function useLastPrIntentError(prId: string | null, generatedAt: string | null): Error | null {
  const generations = useMutationState({
    filters: { mutationKey: getGenerateMutationKey(prId) },
    select: (mutation) => {
      return mutation.state;
    },
  });
  const latestGeneration = generations.at(-1);

  if (latestGeneration?.status !== "error" || isGeneratedAfter(generatedAt, latestGeneration.submittedAt)) {
    return null;
  }

  return latestGeneration.error;
}
