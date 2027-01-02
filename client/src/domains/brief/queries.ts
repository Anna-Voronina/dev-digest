import React from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { SHOWS_OWN_ERROR_META } from "@/lib/mutation-errors";
import { BRIEF_POLL_MS } from "./constants";
import { fetchPrBrief } from "./service";

export function getPrBriefQueryOptions(prId: string | null) {
  return queryOptions({
    queryKey: ["pr-brief", prId],
    queryFn: () => {
      return fetchPrBrief(prId as string);
    },
    enabled: Boolean(prId),
    // Another page can generate a brief at any time.
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      return query.state.data?.is_generating ? BRIEF_POLL_MS : false;
    },
    // The API is local, so it can be read without a network too.
    networkMode: "always",
    // The card shows its own error, and a stopped API mustn't add a toast at every poll.
    meta: SHOWS_OWN_ERROR_META,
  });
}

/**
 * A PR's saved brief, whether it is outdated and whether one is being generated.
 * `prVersion` is what the brief is compared with: it reloads when that changes on the page,
 * because the brief can be loaded before the refreshed PR is saved.
 */
export function usePrBrief(prId: string | null, prVersion: string) {
  const briefQuery = useQuery(getPrBriefQueryOptions(prId));
  const { refetch } = briefQuery;
  const loadedVersionRef = React.useRef(prVersion);

  React.useEffect(() => {
    // The first load is the query's own.
    if (loadedVersionRef.current === prVersion) {
      return;
    }

    loadedVersionRef.current = prVersion;
    void refetch();
  }, [prVersion, refetch]);

  return briefQuery;
}
