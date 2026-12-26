import { describe, it, expect, afterEach, vi } from "vitest";
import type { ReactNode } from "react";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSmartDiff } from "./queries";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function createSmartDiff(path: string) {
  return {
    groups: [{ role: "core", files: [{ path, additions: 1, deletions: 0, finding_lines: [] }] }],
    split_suggestion: { too_big: false, total_lines: 1, proposed_splits: [] },
  };
}

/** The first answer comes at once; later ones wait until the test releases them. */
function stubSmartDiff() {
  const urls: string[] = [];
  const releases: (() => void)[] = [];

  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(new URL(url).pathname);
    const answerNumber = urls.length;

    if (answerNumber > 1) {
      await new Promise<void>((resolve) => {
        releases.push(resolve);
      });
    }

    return new Response(JSON.stringify(createSmartDiff(`file-${answerNumber}.ts`)), { status: 200 });
  });

  return { urls, releases };
}

const PATHS = ["b.ts", "a.ts"];

function renderSmartDiff() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return renderHook(
    ({ prId, headSha, paths }) => {
      return useSmartDiff(prId, headSha, paths);
    },
    {
      initialProps: { prId: "pr-1", headSha: "sha-1", paths: PATHS },
      wrapper: ({ children }: { children: ReactNode }) => {
        return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
      },
    },
  );
}

describe("useSmartDiff", () => {
  it("asks again for a new commit and keeps the old groups until the answer", async () => {
    const server = stubSmartDiff();
    const { result, rerender } = renderSmartDiff();
    await waitFor(() => {
      expect(result.current.data).toEqual(createSmartDiff("file-1.ts"));
    });

    rerender({ prId: "pr-1", headSha: "sha-2", paths: PATHS });
    await waitFor(() => {
      expect(server.releases).toHaveLength(1);
    });

    expect(result.current.data).toEqual(createSmartDiff("file-1.ts"));

    server.releases[0]!();
    await waitFor(() => {
      expect(result.current.data).toEqual(createSmartDiff("file-2.ts"));
    });
    expect(server.urls).toEqual(["/pulls/pr-1/smart-diff", "/pulls/pr-1/smart-diff"]);
  });

  it("asks again for another list of paths, not for another order of the same one", async () => {
    const server = stubSmartDiff();
    const { result, rerender } = renderSmartDiff();
    await waitFor(() => {
      expect(result.current.data).toEqual(createSmartDiff("file-1.ts"));
    });

    rerender({ prId: "pr-1", headSha: "sha-1", paths: ["a.ts", "b.ts"] });
    rerender({ prId: "pr-1", headSha: "sha-1", paths: ["a.ts", "b.ts", "c.ts"] });
    await waitFor(() => {
      expect(server.releases).toHaveLength(1);
    });

    // The first load and the longer list; the reordered one asked nothing.
    expect(server.urls).toHaveLength(2);
    expect(result.current.data).toEqual(createSmartDiff("file-1.ts"));

    server.releases[0]!();
    await waitFor(() => {
      expect(result.current.data).toEqual(createSmartDiff("file-2.ts"));
    });
  });

  it("never shows another PR's groups", async () => {
    const server = stubSmartDiff();
    const { result, rerender } = renderSmartDiff();
    await waitFor(() => {
      expect(result.current.data).toEqual(createSmartDiff("file-1.ts"));
    });

    rerender({ prId: "pr-2", headSha: "sha-1", paths: PATHS });
    await waitFor(() => {
      expect(server.releases).toHaveLength(1);
    });

    expect(result.current.data).toBeUndefined();
    expect(server.urls[1]).toBe("/pulls/pr-2/smart-diff");
    server.releases[0]!();
  });
});
