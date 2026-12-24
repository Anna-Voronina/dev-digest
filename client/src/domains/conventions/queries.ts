import { queryOptions, useQuery } from "@tanstack/react-query";
import { fetchConventions } from "./service";

export function getConventionsQueryOptions(repoId: string) {
  return queryOptions({
    queryKey: ["conventions", repoId],
    queryFn: () => {
      return fetchConventions(repoId);
    },
    enabled: Boolean(repoId),
  });
}

/** A repo's convention candidates and its last scan. */
export function useConventions(repoId: string) {
  return useQuery(getConventionsQueryOptions(repoId));
}
