import { describe, it, expect, afterEach, vi } from "vitest";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { shouldToastMutationError } from "@/lib/mutation-errors";
import { useExtractConventions, useLastExtractionError } from "./mutations";

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderScanHooks(repoId: string) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
  const hooks = renderHook(
    () => {
      return { extract: useExtractConventions(repoId), lastError: useLastExtractionError(repoId) };
    },
    { wrapper },
  );

  return { queryClient, hooks };
}

describe("conventions scan mutation", () => {
  it("keeps a failed scan's error for the page and skips the global toast", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(JSON.stringify({ error: { code: "bad_request", message: "Not indexed yet." } }), { status: 400 });
      }),
    );
    const { queryClient, hooks } = renderScanHooks("r1");

    act(() => {
      hooks.result.current.extract.mutate();
    });

    await waitFor(() => {
      expect(hooks.result.current.lastError?.message).toBe("Not indexed yet.");
    });
    const [scan] = queryClient.getMutationCache().getAll();
    expect(shouldToastMutationError(scan?.meta)).toBe(false);
  });
});
