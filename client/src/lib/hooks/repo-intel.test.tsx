/* useResyncRepoIntel waits for the index to change. Only the fake timers move here,
   so every step is advanced by hand. */
import type { ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RebuildTimeoutError,
  useIsResyncingRepoIntel,
  useLastResyncError,
  useResyncRepoIntel,
} from "./repo-intel";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function respondJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** `readState` answers each read of the index state, counted from the first one. */
function startRebuild(options: { readState: (read: number) => Response; resync?: unknown }) {
  vi.useFakeTimers();
  let reads = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/resync")) {
      return respondJson(options.resync ?? { status: "queued" });
    }

    reads += 1;

    return options.readState(reads);
  });
  const onRebuilt = vi.fn();
  const onTimedOut = vi.fn();
  const queryClient = new QueryClient();
  const { result } = renderHook(
    () => {
      return {
        resync: useResyncRepoIntel("r1", { onRebuilt, onTimedOut }),
        isRunning: useIsResyncingRepoIntel("r1"),
        lastError: useLastResyncError("r1"),
      };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => {
        return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
      },
    },
  );
  act(() => {
    result.current.resync.mutate();
  });

  return {
    result,
    onRebuilt,
    onTimedOut,
    countReads: () => reads,
    advance: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
  };
}

const OLD_STATE = () => respondJson({ updatedAt: "2026-01-01T00:00:00Z" });
const NEW_STATE = () => respondJson({ updatedAt: "2026-01-02T00:00:00Z" });

describe("useResyncRepoIntel", () => {
  it("waits for a new `updatedAt`, also past a failed read, and then runs `onRebuilt`", async () => {
    const rebuild = startRebuild({
      readState: (read) => {
        if (read === 2) {
          return respondJson({}, 500);
        }

        return read < 4 ? OLD_STATE() : NEW_STATE();
      },
    });

    await rebuild.advance(4_000);
    expect(rebuild.countReads()).toBe(3);
    expect(rebuild.result.current.isRunning).toBe(true);
    expect(rebuild.onRebuilt).not.toHaveBeenCalled();

    await rebuild.advance(2_000);
    // TanStack Query hands the result to React in a 0 ms timer.
    await rebuild.advance(10);

    expect(rebuild.onRebuilt).toHaveBeenCalledTimes(1);
    expect(rebuild.result.current.isRunning).toBe(false);
    expect(rebuild.result.current.lastError).toBeNull();
  });

  it("doesn't take an earlier `updatedAt` as the end, such as the epoch of an unreadable state", async () => {
    const rebuild = startRebuild({
      readState: (read) => {
        if (read === 1) {
          return OLD_STATE();
        }

        const updatedAt = read === 2 ? "1970-01-01T00:00:00.000Z" : "2025-12-31T00:00:00Z";

        return read < 4 ? respondJson({ updatedAt }) : NEW_STATE();
      },
    });

    await rebuild.advance(4_000);
    expect(rebuild.countReads()).toBe(3);
    expect(rebuild.result.current.isRunning).toBe(true);
    expect(rebuild.onRebuilt).not.toHaveBeenCalled();

    await rebuild.advance(2_010);
    expect(rebuild.onRebuilt).toHaveBeenCalledTimes(1);
  });

  it("fails when nothing changes within 3 minutes", async () => {
    const rebuild = startRebuild({ readState: OLD_STATE });

    await rebuild.advance(3 * 60_000 - 2_000);
    expect(rebuild.result.current.isRunning).toBe(true);

    await rebuild.advance(4_000);

    expect(rebuild.result.current.isRunning).toBe(false);
    expect(rebuild.result.current.lastError).toBeInstanceOf(RebuildTimeoutError);
    expect(rebuild.onTimedOut).toHaveBeenCalledTimes(1);
    expect(rebuild.onRebuilt).not.toHaveBeenCalled();
  });

  it("fails at once when the server can't start the rebuild", async () => {
    const rebuild = startRebuild({ readState: OLD_STATE, resync: { status: "failed", degraded: true } });

    await rebuild.advance(0);

    expect(rebuild.result.current.lastError).toBeInstanceOf(Error);
    expect(rebuild.countReads()).toBe(1);
    expect(rebuild.result.current.lastError).not.toBeInstanceOf(RebuildTimeoutError);
    expect(rebuild.onRebuilt).not.toHaveBeenCalled();
    expect(rebuild.onTimedOut).not.toHaveBeenCalled();
  });
});
