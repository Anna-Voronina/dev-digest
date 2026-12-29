/* useResyncRepoIntel waits for the re-sync with the ID it got from `POST`. Only the
   fake timers move here, so every step is advanced by hand. */
import type { ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/providers";
import { notify } from "@/lib/toast";
import { useRepos } from "./core";
import {
  RebuildFailedError,
  RebuildTimeoutError,
  useIsResyncingRepoIntel,
  useLastResyncError,
  useRepoIntelStatus,
  useResyncRepoIntel,
  type IResyncRepoIntelOptions,
} from "./repo-intel";

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MINUTE = 60_000;
const ACCEPTED = { status: "accepted", jobId: "job-1" };

type AnswerType = Response | Promise<Response>;

function respondJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function respondResync(state: "running" | "done" | "failed", reason: string | null = null, id = "job-1") {
  return respondJson({ updatedAt: "2026-01-01T00:00:00Z", resync: { id, state, reason } });
}

function hang(): Promise<Response> {
  return new Promise<Response>(() => {});
}

function failNetwork(): Promise<Response> {
  return Promise.reject(new TypeError("Failed to fetch"));
}

interface ISetupOptions {
  /** Answers each read of the index state, counted from the first one. */
  readState?: (read: number) => AnswerType;
  postResync?: () => AnswerType;
  listRepos?: (request: number) => AnswerType;
  /** Also mount the queries of the index state and the repository list. */
  hasPageQueries?: boolean;
  /** Mount only the repository list, as the app does: no page reads the index state as a query. */
  hasRepoList?: boolean;
  queryClient?: QueryClient;
  callbacks?: IResyncRepoIntelOptions;
}

/** The hooks of a page that can rebuild, over a fake `fetch`. */
function setup(options: ISetupOptions = {}) {
  vi.useFakeTimers();
  const counts = { posts: 0, reads: 0, repos: 0 };
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/resync")) {
      counts.posts += 1;

      return options.postResync ? options.postResync() : respondJson(ACCEPTED);
    }

    if (url.endsWith("/repos")) {
      counts.repos += 1;

      return options.listRepos ? options.listRepos(counts.repos) : respondJson([]);
    }

    counts.reads += 1;

    return options.readState ? options.readState(counts.reads) : respondResync("running");
  });

  const callbacks = {
    onRebuilt: vi.fn(options.callbacks?.onRebuilt ?? (() => {})),
    onTimedOut: vi.fn(options.callbacks?.onTimedOut ?? (() => {})),
    onFailed: vi.fn(options.callbacks?.onFailed ?? (() => {})),
  };
  const queryClient = options.queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };

  const usePage = () => {
    useRepos();
    useRepoIntelStatus("r1");
  };
  if (options.hasPageQueries) {
    renderHook(usePage, { wrapper });
  } else if (options.hasRepoList) {
    renderHook(
      () => {
        useRepos();
      },
      { wrapper },
    );
  }

  const renderRebuild = () => {
    return renderHook(
      () => {
        return {
          resync: useResyncRepoIntel("r1", callbacks),
          isRunning: useIsResyncingRepoIntel("r1"),
          lastError: useLastResyncError("r1"),
        };
      },
      { wrapper },
    );
  };
  const view = renderRebuild();

  // TanStack Query hands results to React in a 0 ms timer.
  const advance = async (ms: number) => {
    await act(() => {
      return vi.advanceTimersByTimeAsync(ms);
    });
    await act(() => {
      return vi.advanceTimersByTimeAsync(10);
    });
  };

  return {
    counts,
    callbacks,
    view,
    renderRebuild,
    advance,
    start: async () => {
      act(() => {
        view.result.current.resync.mutate();
      });
      await advance(0);
    },
    getState: () => {
      return view.result.current;
    },
  };
}

describe("useResyncRepoIntel: the result of its own re-sync", () => {
  it("keeps waiting for another ID, none, `running` and a failed read, then ends at its own `done`", async () => {
    const answers: (() => AnswerType)[] = [
      () => {
        return respondResync("done", null, "job-0");
      },
      // A newer `updatedAt` on its own says nothing.
      () => {
        return respondJson({ updatedAt: "2027-01-01T00:00:00Z", resync: null });
      },
      () => {
        return respondResync("running");
      },
      () => {
        return respondJson({}, 500);
      },
      () => {
        return respondResync("failed", "download_failed", "job-0");
      },
      () => {
        return respondResync("done");
      },
    ];
    const rebuild = setup({
      readState: (read) => {
        return answers[read - 1]!();
      },
    });
    await rebuild.start();

    await rebuild.advance(10_000);

    expect(rebuild.counts.reads).toBe(5);
    expect(rebuild.getState().isRunning).toBe(true);
    expect(rebuild.callbacks.onRebuilt).not.toHaveBeenCalled();

    await rebuild.advance(2_000);

    expect(rebuild.getState().isRunning).toBe(false);
    expect(rebuild.getState().lastError).toBeNull();
    expect(rebuild.callbacks.onRebuilt).toHaveBeenCalledTimes(1);
    expect(rebuild.callbacks.onFailed).not.toHaveBeenCalled();
    expect(rebuild.callbacks.onTimedOut).not.toHaveBeenCalled();
  });

  it.each(["download_failed", "not_cloned", "index_build_failed"])(
    "ends with `RebuildFailedError` for `%s` and runs `onFailed` only",
    async (reason) => {
      const rebuild = setup({ readState: () => {
        return respondResync("failed", reason);
      } });
      await rebuild.start();

      await rebuild.advance(2_000);

      const error = rebuild.getState().lastError;
      expect(error).toBeInstanceOf(RebuildFailedError);
      expect(error).not.toBeInstanceOf(RebuildTimeoutError);
      expect((error as RebuildFailedError).reason).toBe(reason);
      expect(rebuild.callbacks.onFailed).toHaveBeenCalledTimes(1);
      expect(rebuild.callbacks.onFailed).toHaveBeenCalledWith(error);
      expect(rebuild.callbacks.onRebuilt).not.toHaveBeenCalled();
      expect(rebuild.callbacks.onTimedOut).not.toHaveBeenCalled();
    },
  );

  it.each<[string, () => AnswerType]>([
    ["the answer has no ID", () => {
      return respondJson({ status: "accepted", degraded: true, reason: "no_handler" });
    }],
    ["the API answers with an error", () => {
      return respondJson({}, 500);
    }],
    ["the API is down", failNetwork],
  ])("ends at once with a plain error when %s, and reads no state", async (_name, postResync) => {
    const rebuild = setup({ postResync });

    await rebuild.start();

    const error = rebuild.getState().lastError;
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(RebuildFailedError);
    expect(error).not.toBeInstanceOf(RebuildTimeoutError);
    expect(rebuild.callbacks.onFailed).toHaveBeenCalledTimes(1);
    expect(rebuild.callbacks.onTimedOut).not.toHaveBeenCalled();

    await rebuild.advance(10_000);
    expect(rebuild.counts.reads).toBe(0);
  });

  it("sends the request and ends with its result while the browser is offline", async () => {
    const rebuild = setup({ readState: () => {
      return respondResync("done");
    } });
    onlineManager.setOnline(false);

    await rebuild.start();
    expect(rebuild.counts.posts).toBe(1);

    await rebuild.advance(2_000);

    expect(rebuild.callbacks.onRebuilt).toHaveBeenCalledTimes(1);
    expect(rebuild.getState().isRunning).toBe(false);
  });
});

describe("useResyncRepoIntel: the 3 minutes", () => {
  it.each<[string, ISetupOptions]>([
    ["the re-sync keeps running", {}],
    ["the `POST` never gets an answer", { postResync: hang }],
    ["a read never gets an answer", { readState: hang }],
  ])("ends with `RebuildTimeoutError` when %s, and sends nothing more", async (_name, options) => {
    const rebuild = setup(options);
    await rebuild.start();

    await rebuild.advance(3 * MINUTE - 1_000);
    expect(rebuild.getState().isRunning).toBe(true);

    await rebuild.advance(1_000);

    expect(rebuild.getState().isRunning).toBe(false);
    expect(rebuild.getState().lastError).toBeInstanceOf(RebuildTimeoutError);
    expect(rebuild.callbacks.onTimedOut).toHaveBeenCalledTimes(1);
    expect(rebuild.callbacks.onFailed).not.toHaveBeenCalled();
    expect(rebuild.callbacks.onRebuilt).not.toHaveBeenCalled();

    const sent = { ...rebuild.counts };
    await rebuild.advance(MINUTE);
    expect(rebuild.counts).toEqual(sent);
  });

  it("reads no state when the `POST` is answered after the 3 minutes", async () => {
    let answerPost: (response: Response) => void = () => {};
    const rebuild = setup({
      postResync: () => {
        return new Promise<Response>((resolve) => {
          answerPost = resolve;
        });
      },
    });
    await rebuild.start();
    await rebuild.advance(3 * MINUTE);

    await act(async () => {
      return answerPost(respondJson(ACCEPTED));
    });
    await rebuild.advance(10_000);

    expect(rebuild.counts.reads).toBe(0);
  });

  it("waits for neither `onTimedOut` nor the reloads", async () => {
    const rebuild = setup({
      hasPageQueries: true,
      // Only the first read of the page's own query answers.
      readState: (read) => {
        return read === 1 ? respondResync("running") : hang();
      },
      callbacks: {
        onTimedOut: () => {
          return new Promise<void>(() => {});
        },
      },
    });
    await rebuild.start();

    await rebuild.advance(3 * MINUTE);

    expect(rebuild.callbacks.onTimedOut).toHaveBeenCalledTimes(1);
    expect(rebuild.getState().isRunning).toBe(false);
    expect(rebuild.getState().lastError).toBeInstanceOf(RebuildTimeoutError);
  });
});

describe("useResyncRepoIntel: what follows the end", () => {
  it.each<[string, "onRebuilt" | "onFailed", "done" | "failed", string | null]>([
    ["success", "onRebuilt", "done", null],
    ["failure", "onFailed", "failed", "index_build_failed"],
  ])("runs the callback of a %s without waiting for slow reloads, then waits for it", async (_name, name, state, reason) => {
    let finishCallback: () => void = () => {};
    const rebuild = setup({
      hasPageQueries: true,
      // The page's first requests answer; the reloads never do.
      readState: (read) => {
        if (read === 1) {
          return respondResync("running", null, "job-0");
        }

        return read === 2 ? respondResync(state, reason) : hang();
      },
      listRepos: (request) => {
        return request === 1 ? respondJson([]) : hang();
      },
      callbacks: {
        [name]: () => {
          return new Promise<void>((resolve) => {
            finishCallback = resolve;
          });
        },
      },
    });
    await rebuild.advance(0);
    await rebuild.start();

    await rebuild.advance(2_000);

    expect(rebuild.counts.reads).toBe(3);
    expect(rebuild.counts.repos).toBe(2);
    expect(rebuild.callbacks[name]).toHaveBeenCalledTimes(1);
    expect(rebuild.getState().isRunning).toBe(true);

    await act(async () => {
      return finishCallback();
    });
    await rebuild.advance(0);

    expect(rebuild.getState().isRunning).toBe(false);
  });

  it.each<[string, ISetupOptions, number]>([
    ["after `done`", { readState: () => {
      return respondResync("done");
    } }, 2],
    ["after a failed rebuild", { readState: () => {
      return respondResync("failed", "download_failed");
    } }, 2],
    ["not after a timeout", {}, 1],
    ["not when the rebuild couldn't be started", { postResync: () => {
      return respondJson({ status: "accepted" });
    } }, 1],
  ])("reloads the repository list %s", async (_name, options, requests) => {
    const rebuild = setup({ ...options, hasPageQueries: true });
    await rebuild.advance(0);
    expect(rebuild.counts.repos).toBe(1);

    await rebuild.start();
    await rebuild.advance(3 * MINUTE);

    expect(rebuild.getState().isRunning).toBe(false);
    expect(rebuild.counts.repos).toBe(requests);
  });

  it("shows no toast when the API is down, although a failed reload of the list would show one", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    /** The repository list answers once, and then the API can't be reached. */
    const startWithListDown = async (postResync: () => AnswerType) => {
      const rebuild = setup({
        hasRepoList: true,
        queryClient: createQueryClient(),
        postResync,
        readState: () => {
          return respondResync("done");
        },
        listRepos: (request) => {
          return request === 1 ? respondJson([]) : failNetwork();
        },
      });
      await rebuild.advance(0);
      await rebuild.start();
      // Long enough for the query's one retry.
      await rebuild.advance(10_000);

      return rebuild;
    };

    const notStarted = await startWithListDown(failNetwork);

    expect(notStarted.getState().lastError).toBeInstanceOf(Error);
    expect(toast).not.toHaveBeenCalled();
    cleanup();

    // The toast can happen: this rebuild ends, so the list is reloaded and fails.
    await startWithListDown(() => {
      return respondJson(ACCEPTED);
    });

    expect(toast).toHaveBeenCalled();
  });

  /** The repository list answers once, then the API can't be reached; the rebuild ends as `state` says. */
  async function endRebuildWithListDown(state: "done" | "failed", reason: string | null) {
    const rebuild = setup({
      hasRepoList: true,
      queryClient: createQueryClient(),
      readState: () => respondResync(state, reason),
      listRepos: (request) => (request === 1 ? respondJson([]) : failNetwork()),
    });
    await rebuild.advance(0);
    await rebuild.start();
    // Long enough for the poll and the query's one retry.
    await rebuild.advance(10_000);

    return rebuild;
  }

  it.each(["download_failed", "not_cloned", "index_build_failed"])(
    "adds no toast when the list can't be reloaded after `%s`, and one after a success",
    async (reason) => {
      const toast = vi.spyOn(notify, "error").mockImplementation(() => {});

      const failed = await endRebuildWithListDown("failed", reason);

      // The first request, the reload and its retry.
      expect(failed.counts.repos).toBe(3);
      expect(failed.getState().lastError).toBeInstanceOf(RebuildFailedError);
      expect(toast).not.toHaveBeenCalled();
      cleanup();

      const succeeded = await endRebuildWithListDown("done", null);

      expect(succeeded.counts.repos).toBe(3);
      expect(toast).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps the error for 5 minutes after the page is left, and drops it on a new start", async () => {
    const rebuild = setup({ readState: () => {
      return respondResync("failed", "download_failed");
    } });
    await rebuild.start();
    await rebuild.advance(2_000);
    rebuild.view.unmount();
    await rebuild.advance(4 * MINUTE);

    const back = rebuild.renderRebuild();
    expect(back.result.current.lastError).toBeInstanceOf(RebuildFailedError);

    act(() => {
      back.result.current.resync.mutate();
    });
    await rebuild.advance(0);
    expect(back.result.current.isRunning).toBe(true);
    expect(back.result.current.lastError).toBeNull();
  });

  it("drops the error 5 minutes after the page is left", async () => {
    const rebuild = setup({ readState: () => {
      return respondResync("failed", "download_failed");
    } });
    await rebuild.start();
    await rebuild.advance(2_000);
    rebuild.view.unmount();

    await rebuild.advance(5 * MINUTE + 1_000);

    expect(rebuild.renderRebuild().result.current.lastError).toBeNull();
  });
});
