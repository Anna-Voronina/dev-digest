import { useCallback } from "react";
import { queryOptions, useQuery, useQueryClient, type InvalidateOptions } from "@tanstack/react-query";
import { SHOWS_OWN_ERROR_META } from "@/lib/mutation-errors";
import { fetchAttachments, fetchDocuments, fetchDocumentText } from "./service";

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
    queryFn: () => {
      return fetchDocuments(repoId);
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

export function useDocuments(repoId: string) {
  return useQuery(getDocumentsQueryOptions(repoId));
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
