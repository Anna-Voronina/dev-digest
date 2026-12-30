/* hooks/repo-intel.ts — React Query hooks for the repo-intel (T3) index state.
   Mirrors hooks/context.ts (useIndexStatus/useReindex) but targets the
   repo-intel facade's HTTP surface:
     GET  /repos/:id/index-state  → RepoIndexState, with the latest re-sync
     POST /repos/:id/resync       → fetch the default branch + reindex (202 with
                                     the ID of the re-sync): incremental, or in
                                     full when the index is incomplete. NOT a
                                     destructive re-clone. */
"use client";

import type { RepoIndexState, ResyncAccepted, ResyncFailureReason } from "@devdigest/shared";
import {
  useIsMutating,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type InvalidateOptions,
} from "@tanstack/react-query";
import { api } from "../api";
import { SHOWS_OWN_ERROR_META, SILENT_RELOAD_OPTIONS } from "../mutation-errors";
import { REPOS_QUERY_KEY } from "./core";

/** How often a running rebuild reads the index state, and when it gives up. */
const RESYNC_POLL_MS = 2_000;
const RESYNC_TIMEOUT_MS = 3 * 60_000;

export interface IResyncRepoIntelOptions {
  /** Runs when the rebuild ended, also if the component is gone by then. */
  onRebuilt?: () => void | Promise<void>;
  /** Runs when the wait is given up: the rebuild may have ended unnoticed, or still be running. */
  onTimedOut?: () => void | Promise<void>;
  /** Runs for every other error: the rebuild failed, or it couldn't be started. */
  onFailed?: (error: Error) => void | Promise<void>;
}

/** The rebuild started, but didn't end in time. */
export class RebuildTimeoutError extends Error {}

/** The re-sync ran and failed. */
export class RebuildFailedError extends Error {
  constructor(readonly reason: ResyncFailureReason) {
    super("The rebuild failed.");
  }
}

function getRepoIntelStateKey(repoId: string | null | undefined) {
  return ["repo-intel-state", repoId] as const;
}

function getResyncMutationKey(repoId: string | null | undefined) {
  return ["resync-repo-intel", repoId] as const;
}

function fetchRepoIntelState(repoId: string | null | undefined): Promise<RepoIndexState> {
  return api.get<RepoIndexState>(`/repos/${repoId}/index-state`);
}

function waitForNextPoll(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, RESYNC_POLL_MS);
  });
}

/**
 * Starts a resync and waits until it ends. The resync runs as a background job, so the
 * index state is read until it says how the re-sync with our ID ended. Sends nothing
 * more once `checkIsOver` is true.
 */
async function followResync(
  repoId: string | null | undefined,
  checkIsOver: () => boolean,
): Promise<void> {
  const answer = await api.post<ResyncAccepted>(`/repos/${repoId}/resync`);

  if (!("jobId" in answer)) {
    throw new Error("The server couldn't start the rebuild.");
  }

  const { jobId } = answer;

  while (!checkIsOver()) {
    await waitForNextPoll();

    if (checkIsOver()) {
      return;
    }

    // A failed read says nothing about the job, so the wait goes on.
    const state = await fetchRepoIntelState(repoId).catch(() => {
      return null;
    });
    const resync = state?.resync;

    // Another ID, or none, says nothing about our re-sync.
    if (resync?.id !== jobId) {
      continue;
    }

    if (resync.state === "done") {
      return;
    }

    if (resync.state === "failed") {
      // A failed re-sync always has a reason.
      throw new RebuildFailedError(resync.reason ?? "index_build_failed");
    }
  }
}

/**
 * Runs one resync, for 3 minutes at most. The limit also ends the wait for a request
 * that never gets an answer.
 */
async function rebuildIndex(repoId: string | null | undefined): Promise<void> {
  let isOver = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      isOver = true;
      reject(new RebuildTimeoutError("The rebuild didn't finish in time."));
    }, RESYNC_TIMEOUT_MS);
  });

  try {
    await Promise.race([
      followResync(repoId, () => {
        return isOver;
      }),
      timeout,
    ]);
  } finally {
    clearTimeout(timeoutId);
  }
}

/** GET /repos/:id/index-state → current repo-intel index state.
    While `poll` is true, refetch on an interval so a running resync's result
    becomes visible. The caller owns when to stop polling: the status enum is
    terminal-only, and `resync` says how a re-sync ended. */
export function useRepoIntelStatus(repoId: string | null | undefined, poll = false) {
  return useQuery({
    queryKey: getRepoIntelStateKey(repoId),
    queryFn: () => {
      return fetchRepoIntelState(repoId);
    },
    enabled: !!repoId,
    refetchInterval: poll ? 1500 : false,
  });
}

/**
 * POST /repos/:id/resync → fetch latest + reindex (resync, not re-clone). The mutation
 * stays pending until the re-sync ends and the callback has run. It never waits for the
 * reloads of the index state and the repository list, so a slow one holds nothing back.
 * A wait that is given up doesn't wait for the callback either, because the API may not
 * be answering. The rebuild and its error are kept while the component that called `mutate`
 * is mounted, and for 5 minutes after that.
 */
export function useResyncRepoIntel(
  repoId: string | null | undefined,
  { onRebuilt, onTimedOut, onFailed }: IResyncRepoIntelOptions = {},
) {
  const queryClient = useQueryClient();

  const reloadIndexState = () => {
    void queryClient.invalidateQueries({ queryKey: getRepoIntelStateKey(repoId) });
  };

  // Only after a rebuild that ran and ended: it saves the default branch, also when it then
  // fails. Otherwise the API may be down, and a failed reload of the list shows a toast.
  const reloadRepos = (options?: InvalidateOptions) => {
    void queryClient.invalidateQueries({ queryKey: REPOS_QUERY_KEY }, options);
  };

  return useMutation({
    mutationKey: getResyncMutationKey(repoId),
    // The page shows a failed rebuild itself, so no toast as well.
    meta: SHOWS_OWN_ERROR_META,
    // The API runs on the same computer, so it is reached also while the browser is offline.
    // By default the request would wait for the network, and the rebuild would never end.
    networkMode: "always",
    mutationFn: () => {
      return rebuildIndex(repoId);
    },
    onSuccess: async () => {
      reloadIndexState();
      reloadRepos();
      await onRebuilt?.();
    },
    onError: async (error) => {
      reloadIndexState();

      if (error instanceof RebuildFailedError) {
        // The page says that the rebuild failed, so a failed reload adds no toast.
        reloadRepos(SILENT_RELOAD_OPTIONS);
      }

      if (error instanceof RebuildTimeoutError) {
        void onTimedOut?.();
        return;
      }

      await onFailed?.(error);
    },
  });
}

/** True while this repo's index is being rebuilt, also after leaving the page and coming back. */
export function useIsResyncingRepoIntel(repoId: string | null | undefined): boolean {
  return useIsMutating({ mutationKey: getResyncMutationKey(repoId) }) > 0;
}

/**
 * The error of this repo's latest rebuild, or null when it succeeded or is running.
 * Read from the mutation cache, so it survives leaving the page and coming back, within the
 * 5 minutes of `useResyncRepoIntel`.
 */
export function useLastResyncError(repoId: string | null | undefined): Error | null {
  const resyncs = useMutationState({
    filters: { mutationKey: getResyncMutationKey(repoId) },
    select: (mutation) => {
      return mutation.state;
    },
  });
  const latestResync = resyncs.at(-1);

  return latestResync?.status === "error" ? latestResync.error : null;
}
