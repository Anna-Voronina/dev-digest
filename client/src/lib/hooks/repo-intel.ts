/* hooks/repo-intel.ts — React Query hooks for the repo-intel (T3) index state.
   Mirrors hooks/context.ts (useIndexStatus/useReindex) but targets the
   repo-intel facade's HTTP surface:
     GET  /repos/:id/index-state  → RepoIntelState
     POST /repos/:id/resync       → fetch latest from origin + reindex (202):
                                     incremental, or in full when the index is
                                     incomplete. NOT a destructive re-clone. */
"use client";

import { useIsMutating, useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { SHOWS_OWN_ERROR_META } from "../mutation-errors";

/** How often a running rebuild reads the index state, and when it gives up. */
const RESYNC_POLL_MS = 2_000;
const RESYNC_TIMEOUT_MS = 3 * 60_000;

/** Subset of the server's IndexState the badge + completion-poll need (kept
    local — not in @devdigest/shared, since repo-intel types live server-side). */
export interface RepoIntelState {
  status: "full" | "partial" | "degraded" | "failed";
  filesIndexed: number;
  filesSkipped: number;
  /** Advances when a resync writes a new index row → the UI's completion signal. */
  lastIndexedSha: string;
  updatedAt: string;
  degraded?: boolean;
  degradedReason?: string;
  reason?: string;
}

export interface IResyncRepoIntelOptions {
  /** Runs when the rebuild ended, also if the component is gone by then. */
  onRebuilt?: () => void | Promise<void>;
  /** Runs when the wait is given up: the rebuild may have ended unnoticed, or still be running. */
  onTimedOut?: () => void | Promise<void>;
}

/** The rebuild started, but didn't end in time. Any other error means it didn't start. */
export class RebuildTimeoutError extends Error {}

function getRepoIntelStateKey(repoId: string | null | undefined) {
  return ["repo-intel-state", repoId] as const;
}

function getResyncMutationKey(repoId: string | null | undefined) {
  return ["resync-repo-intel", repoId] as const;
}

function fetchRepoIntelState(repoId: string | null | undefined): Promise<RepoIntelState> {
  return api.get<RepoIntelState>(`/repos/${repoId}/index-state`);
}

function waitForNextPoll(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, RESYNC_POLL_MS);
  });
}

/**
 * Starts a resync and waits until the index is written again. The resync runs as a
 * background job, so a later `updatedAt` is the only sign that it ended. An earlier one
 * isn't: the server answers with the epoch when it can't read the state.
 */
async function rebuildIndex(repoId: string | null | undefined): Promise<void> {
  const { updatedAt: previousUpdatedAt } = await fetchRepoIntelState(repoId);
  const answer = await api.post<{ status: string; degraded?: boolean }>(`/repos/${repoId}/resync`);

  if (answer.degraded) {
    throw new Error("The server couldn't start the rebuild.");
  }

  const deadline = Date.now() + RESYNC_TIMEOUT_MS;

  while (Date.now() < deadline) {
    await waitForNextPoll();

    // A failed read says nothing about the job, so the wait goes on.
    const state = await fetchRepoIntelState(repoId).catch(() => {
      return null;
    });

    if (state && Date.parse(state.updatedAt) > Date.parse(previousUpdatedAt)) {
      return;
    }
  }

  throw new RebuildTimeoutError("The rebuild didn't finish in time.");
}

/** GET /repos/:id/index-state → current repo-intel index state.
    While `poll` is true, refetch on an interval so a running resync's result
    becomes visible. The caller (ProjectContextView) owns when to stop polling
    (the status enum is terminal-only, so completion is detected by watching
    `lastIndexedSha`/`updatedAt` advance, not by status). */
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
 * stays pending until the index is written again or the wait is given up, and the callback has run.
 */
export function useResyncRepoIntel(
  repoId: string | null | undefined,
  { onRebuilt, onTimedOut }: IResyncRepoIntelOptions = {},
) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: getResyncMutationKey(repoId),
    // The page shows a failed rebuild itself, so no toast as well.
    meta: SHOWS_OWN_ERROR_META,
    mutationFn: () => {
      return rebuildIndex(repoId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: getRepoIntelStateKey(repoId) });
      await onRebuilt?.();
    },
    onError: async (error) => {
      if (error instanceof RebuildTimeoutError) {
        await queryClient.invalidateQueries({ queryKey: getRepoIntelStateKey(repoId) });
        await onTimedOut?.();
      }
    },
  });
}

/** True while this repo's index is being rebuilt, also after leaving the page and coming back. */
export function useIsResyncingRepoIntel(repoId: string | null | undefined): boolean {
  return useIsMutating({ mutationKey: getResyncMutationKey(repoId) }) > 0;
}

/**
 * The error of this repo's latest rebuild, or null when it succeeded or is running.
 * Read from the mutation cache, so it survives leaving the page and coming back.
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
