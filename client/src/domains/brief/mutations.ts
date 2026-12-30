import { useIsMutating, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import { SHOWS_OWN_ERROR_META } from "@/lib/mutation-errors";
import { getPrBriefQueryOptions } from "./queries";
import { generatePrBrief } from "./service";
import type { IBriefGeneration } from "./types";

function getGenerateMutationKey(prId: string | null) {
  return ["generate-pr-brief", prId] as const;
}

interface IUseBriefGenerationOptions {
  /** Called after a new brief is in the cache. The server also refreshed the PR by then. */
  onGenerated?: () => void;
}

/**
 * The generation of a PR's brief as this page sees it. `generate` does nothing while one
 * is running. `error` is the one of the latest generation until a new one starts.
 * Call it where it stays mounted as long as the error has to show.
 */
export function useBriefGeneration(
  prId: string | null,
  { onGenerated }: IUseBriefGenerationOptions = {},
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
      onGenerated?.();
    },
    // The brief may have been saved although its answer got lost.
    onError: () => {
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
  const error = latestGeneration?.status === "error" ? latestGeneration.error : null;

  const generate = () => {
    // Asked of the cache, because a second click can come before the button is disabled.
    if (!prId || queryClient.isMutating({ mutationKey }) > 0) {
      return;
    }

    mutate();
  };

  return { generate, isGenerating, error };
}
