import { queryOptions, useQuery, useQueryClient, type InvalidateOptions } from "@tanstack/react-query";
import { fetchPrIntent } from "./service";

/** How often the state is reloaded while the server prepares an intent. */
const PREPARING_POLL_MS = 4_000;

export function getPrIntentQueryOptions(prId: string | null) {
  return queryOptions({
    queryKey: ["pr-intent", prId],
    queryFn: () => {
      return fetchPrIntent(prId as string);
    },
    enabled: Boolean(prId),
    refetchInterval: (query) => {
      return query.state.data?.is_generating ? PREPARING_POLL_MS : false;
    },
  });
}

/** A PR's saved intent, whether it is outdated and whether one is being prepared. */
export function usePrIntent(prId: string | null) {
  return useQuery(getPrIntentQueryOptions(prId));
}

/** Reloads a PR's intent, for events that can change it, such as a review run. */
export function useInvalidatePrIntent(prId: string | null) {
  const queryClient = useQueryClient();

  return (options?: InvalidateOptions) => {
    return queryClient.invalidateQueries({ queryKey: getPrIntentQueryOptions(prId).queryKey }, options);
  };
}
