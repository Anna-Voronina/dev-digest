import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ChangeAttachmentsInput, ProjectAttachments } from "@devdigest/shared";
import { REPOS_QUERY_KEY } from "@/lib/hooks/core";
import {
  RebuildTimeoutError,
  useIsResyncingRepoIntel,
  useLastResyncError,
  useResyncRepoIntel,
} from "@/lib/hooks/repo-intel";
import { SHOWS_OWN_ERROR_META, SILENT_RELOAD_OPTIONS } from "@/lib/mutation-errors";
import { getAttachmentsQueryOptions, getDocumentsQueryOptions, useInvalidateProjectContext } from "./queries";
import { changeAttachments, setAgentAttachments, setSkillAttachments } from "./service";
import type { ISetAgentAttachmentsInput, ISetSkillAttachmentsInput } from "./types";

export interface IResyncDocumentsOptions {
  /**
   * Runs when the re-sync succeeded (`null`), failed or was no longer waited for
   * (`RebuildTimeoutError`), also if the component is gone by then.
   */
  onEnded?: (error: Error | null) => void | Promise<void>;
}

/** What every save does: the answer is the new attachments, and it changes the agent counts. */
function useSaveAttachments<TInput>(repoId: string, save: (input: TInput) => Promise<ProjectAttachments>) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: save,
    // The tabs and the dialog show a failed save themselves.
    meta: SHOWS_OWN_ERROR_META,
    // The API runs on the same computer. By default the save would wait while the browser is offline.
    networkMode: "always",
    onSuccess: async (attachments) => {
      const { queryKey } = getAttachmentsQueryOptions(repoId);

      // A request started before the save ended would bring the old lists back.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, attachments);
      void queryClient.invalidateQueries({ queryKey: getDocumentsQueryOptions(repoId).queryKey });
    },
  });
}

/** Replaces an agent's whole list for this repository. */
export function useSetAgentAttachments(repoId: string) {
  return useSaveAttachments(repoId, (input: ISetAgentAttachmentsInput) => {
    return setAgentAttachments(repoId, input);
  });
}

/** Replaces a skill's whole list for this repository. */
export function useSetSkillAttachments(repoId: string) {
  return useSaveAttachments(repoId, (input: ISetSkillAttachmentsInput) => {
    return setSkillAttachments(repoId, input);
  });
}

/** Attaches one document to agents and skills, and detaches it from others. */
export function useChangeAttachments(repoId: string) {
  return useSaveAttachments(repoId, (input: ChangeAttachmentsInput) => {
    return changeAttachments(repoId, input);
  });
}

/**
 * Re-syncs the local copy, then reloads the documents and attachments. Every caller sees the
 * same running re-sync. A failed one's error stays while the component that called `resync`
 * is mounted, and for 5 minutes after that.
 */
export function useResyncDocuments(repoId: string, { onEnded }: IResyncDocumentsOptions = {}) {
  const queryClient = useQueryClient();
  const reloadProjectContext = useInvalidateProjectContext(repoId);

  const endResync = async (error: Error | null) => {
    await Promise.all([reloadProjectContext(), onEnded?.(error)]);
  };

  const resyncMutation = useResyncRepoIntel(repoId, {
    onRebuilt: () => {
      return endResync(null);
    },
    onTimedOut: () => {
      // The hook reloads the repositories only after a re-sync that ended. The API may be
      // down here, and the page says why, so a failed reload adds no toast.
      void queryClient.invalidateQueries({ queryKey: REPOS_QUERY_KEY }, SILENT_RELOAD_OPTIONS);

      return endResync(new RebuildTimeoutError());
    },
    onFailed: endResync,
  });
  const isResyncing = useIsResyncingRepoIntel(repoId);
  const error = useLastResyncError(repoId);

  const resync = () => {
    resyncMutation.mutate();
  };

  return { resync, isResyncing, error };
}
