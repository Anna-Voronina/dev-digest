import { queryOptions, useQuery } from "@tanstack/react-query";
import { fetchSmartDiff } from "./service";

/**
 * A file's role depends only on its path, so the key carries what changes the files:
 * `headSha` and the PR's paths. The paths can change under the same head commit, for
 * example with another base branch. The groups then reload by themselves after the PR did.
 */
export function getSmartDiffQueryOptions(prId: string | null, headSha: string, paths: string[] = []) {
  return queryOptions({
    // Sorted, so that the files' order doesn't matter.
    queryKey: ["smart-diff", prId, headSha, [...paths].sort()],
    queryFn: () => {
      return fetchSmartDiff(prId as string);
    },
    enabled: Boolean(prId),
    // New files or a new commit keep the old groups until the answer; another PR never shows them.
    placeholderData: (previousData, previousQuery) => {
      return previousQuery?.queryKey[1] === prId ? previousData : undefined;
    },
  });
}

export function useSmartDiff(prId: string | null, headSha: string, paths?: string[]) {
  return useQuery(getSmartDiffQueryOptions(prId, headSha, paths));
}
