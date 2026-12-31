import { useIsMutating, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { isGeneratedAfter } from "@/domains/shared/utils";
import { SHOWS_OWN_ERROR_META } from "@/lib/mutation-errors";
import { getPrBriefQueryOptions } from "./queries";
import { generatePrBrief } from "./service";
import type { IBriefGeneration } from "./types";

function getGenerateMutationKey(prId: string | null) {
  return ["generate-pr-brief", prId] as const;
}

interface IUseBriefGenerationOptions {
  /**
   * Called when a request ends: after a success, once the new brief is in the cache, and after
   * a failure. The server refreshes the PR at the start of a generation, so it can have done
   * that in both cases, but not if it refused the request or never got it.
   */
  onRequestEnded?: (hasFailed: boolean) => void;
}

/**
 * The generation of a PR's brief as this page sees it. `generate` does nothing while one
 * is running. `getError` returns the error of the latest generation until a new one starts,
 * or until the page shows a brief that was generated after the failed one started.
 * Call it where it stays mounted as long as the error has to show.
 */
export function useBriefGeneration(
  prId: string | null,
  { onRequestEnded }: IUseBriefGenerationOptions = {},
): IBriefGeneration {
  const queryClient = useQueryClient();
  const mutationKey = getGenerateMutationKey(prId);
  const { mutate } = useMutation({
    mutationKey,
    // The card shows a failed generation itself, so no toast as well.
    meta: SHOWS_OWN_ERROR_META,
    // Or without a network the request is never sent, and the button waits forever.
    networkMode: "always",
    mutationFn: () => {
      return generatePrBrief(prId as string);
    },
    onSuccess: async (state) => {
      const { queryKey } = getPrBriefQueryOptions(prId);

      // A request started before the generation ended would overwrite the new brief.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, state);
      onRequestEnded?.(false);
    },
    // The brief may have been saved although its answer got lost.
    onError: () => {
      onRequestEnded?.(true);

      return queryClient.invalidateQueries({ queryKey: getPrBriefQueryOptions(prId).queryKey });
    },
  });

  const isGenerating = useIsMutating({ mutationKey }) > 0;
  const generations = useMutationState({
    filters: { mutationKey },
    select: (mutation) => {
      return mutation.state;
    },
  });
  const latestGeneration = generations.at(-1);

  // The server finishes and saves also when the connection to the page broke.
  const getError = (shownGeneratedAt: string | null) => {
    if (latestGeneration?.status !== "error" || isGeneratedAfter(shownGeneratedAt, latestGeneration.submittedAt)) {
      return null;
    }

    return latestGeneration.error;
  };

  const generate = () => {
    // Asked of the cache, because a second click can come before the button is disabled.
    if (!prId || queryClient.isMutating({ mutationKey }) > 0) {
      return;
    }

    mutate();
  };

  return { generate, isGenerating, getError };
}
