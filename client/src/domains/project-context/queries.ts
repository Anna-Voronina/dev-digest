import { useCallback } from "react";
import { queryOptions, useQuery, useQueryClient, type InvalidateOptions } from "@tanstack/react-query";
import type { ProjectDocuments } from "@devdigest/shared";
import { REPOS_QUERY_KEY } from "@/lib/hooks/core";
import { SHOWS_OWN_ERROR_META, SILENT_RELOAD_OPTIONS } from "@/lib/mutation-errors";
import { fetchAttachments, fetchDocuments, fetchDocumentText } from "./service";

/** How often the list is asked for again while the repository isn't cloned. */
const CLONE_CHECK_INTERVAL_MS = 5_000;

/** The shared start of every key of one repository. */
export function getProjectContextKey(repoId: string | null) {
  return ["project-context", repoId] as const;
}

/*
 * All three are stale at once: other pages change agents and skills, and the data comes from
 * the local API. The page, the tabs and the dialog show their own errors.
 */

export function getDocumentsQueryOptions(repoId: string) {
  return queryOptions({
    queryKey: [...getProjectContextKey(repoId), "documents"],
    queryFn: async ({ client, queryKey }) => {
      const previous = client.getQueryData<ProjectDocuments>(queryKey);
      const documents = await fetchDocuments(repoId);

      // The server saves the real default branch together with the clone, and links use it.
      // Also on the first answer: the clone can have finished while another page was open.
      if (previous?.is_cloned !== true && documents.is_cloned) {
        void client.invalidateQueries({ queryKey: REPOS_QUERY_KEY }, SILENT_RELOAD_OPTIONS);
      }

      return documents;
    },
    enabled: Boolean(repoId),
    staleTime: 0,
    meta: SHOWS_OWN_ERROR_META,
  });
}

export function getDocumentTextQueryOptions(repoId: string, path: string) {
  return queryOptions({
    queryKey: [...getProjectContextKey(repoId), "text", path],
    queryFn: () => {
      return fetchDocumentText(repoId, path);
    },
    enabled: Boolean(repoId && path),
    staleTime: 0,
    meta: SHOWS_OWN_ERROR_META,
  });
}

export function getAttachmentsQueryOptions(repoId: string) {
  return queryOptions({
    queryKey: [...getProjectContextKey(repoId), "attachments"],
    queryFn: () => {
      return fetchAttachments(repoId);
    },
    enabled: Boolean(repoId),
    staleTime: 0,
    meta: SHOWS_OWN_ERROR_META,
  });
}

/**
 * While the repository isn't cloned, the list is asked for again until it is. Pass
 * `isShown: false` while nothing of it is on screen, such as for a hidden tab.
 */
export function useDocuments(repoId: string, { isShown = true }: { isShown?: boolean } = {}) {
  return useQuery({
    ...getDocumentsQueryOptions(repoId),
    refetchInterval: ({ state }) => {
      return isShown && state.data?.is_cloned === false ? CLONE_CHECK_INTERVAL_MS : false;
    },
  });
}

/** Pass `isEnabled: false` for a document whose text isn't asked for. */
export function useDocumentText(repoId: string, path: string, { isEnabled = true }: { isEnabled?: boolean } = {}) {
  const options = getDocumentTextQueryOptions(repoId, path);

  return useQuery({ ...options, enabled: isEnabled && options.enabled });
}

export function useAttachments(repoId: string) {
  return useQuery(getAttachmentsQueryOptions(repoId));
}

/** Reloads everything of one repository. Without a repository it reloads nothing. */
export function useInvalidateProjectContext(repoId: string | null): (options?: InvalidateOptions) => Promise<void> {
  const queryClient = useQueryClient();

  return useCallback(
    (options?: InvalidateOptions) => {
      return queryClient.invalidateQueries({ queryKey: getProjectContextKey(repoId) }, options);
    },
    [queryClient, repoId],
  );
}
