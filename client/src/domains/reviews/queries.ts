import { queryOptions, useQuery } from "@tanstack/react-query";
import { fetchSmartDiff } from "./service";

/**
 * The key carries `headSha`: a file's role depends only on its path, and the files
 * change with a new commit, so the groups reload by themselves after the PR did.
 */
export function getSmartDiffQueryOptions(prId: string | null, headSha: string) {
  return queryOptions({
    queryKey: ["smart-diff", prId, headSha],
    queryFn: () => {
      return fetchSmartDiff(prId as string);
    },
    enabled: Boolean(prId),
    // A new commit keeps the old groups until the answer; another PR never shows them.
    placeholderData: (previousData, previousQuery) => {
      return previousQuery?.queryKey[1] === prId ? previousData : undefined;
    },
  });
}

export function useSmartDiff(prId: string | null, headSha: string) {
  return useQuery(getSmartDiffQueryOptions(prId, headSha));
}
