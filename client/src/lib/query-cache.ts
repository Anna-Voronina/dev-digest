import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Forgets the cached data of something that was just deleted. Data a page still
 * shows is only marked stale: removing it would make that page request the
 * deleted item again and show its 404 until the user is taken elsewhere.
 */
export function forgetDeletedData(queryClient: QueryClient, queryKey: QueryKey): void {
  queryClient.removeQueries({ queryKey, type: "inactive" });
  queryClient.invalidateQueries({ queryKey, refetchType: "none" });
}
