import { describe, it, expect, afterEach, vi } from "vitest";
import { ApiError } from "./api";
import { SHOWS_OWN_ERROR_META } from "./mutation-errors";
import { createQueryClient } from "./providers";
import { notify } from "./toast";

afterEach(() => {
  vi.restoreAllMocks();
});

async function runFailingMutation(meta?: Record<string, unknown>) {
  const queryClient = createQueryClient();
  const mutation = queryClient.getMutationCache().build(queryClient, {
    mutationFn: async () => {
      throw new Error("Scan failed on the server");
    },
    meta,
  });

  await mutation.execute(undefined).catch(() => {
    return undefined;
  });
}

async function runFailingQuery(error: Error, meta?: Record<string, unknown>) {
  const queryClient = createQueryClient();

  await queryClient
    .fetchQuery({
      queryKey: ["failing"],
      queryFn: async () => {
        throw error;
      },
      retry: false,
      meta,
    })
    .catch(() => {
      return undefined;
    });
}

describe("createQueryClient", () => {
  it("toasts a failed mutation, unless its page shows the error itself", async () => {
    const showError = vi.spyOn(notify, "error");

    await runFailingMutation();
    expect(showError).toHaveBeenCalledWith("Scan failed on the server");

    showError.mockClear();
    await runFailingMutation(SHOWS_OWN_ERROR_META);
    expect(showError).not.toHaveBeenCalled();
  });

  it("toasts a failed query only when the API is unreachable or fails", async () => {
    const showError = vi.spyOn(notify, "error");

    await runFailingQuery(new ApiError("Not found", 404));
    expect(showError).not.toHaveBeenCalled();

    await runFailingQuery(new ApiError("Server error", 500));
    expect(showError).toHaveBeenCalledWith("Server error");

    showError.mockClear();
    await runFailingQuery(new ApiError("Can't reach the API", 0));
    expect(showError).toHaveBeenCalledWith("Can't reach the API");
  });

  it("never toasts a failed query whose page shows the error itself", async () => {
    const showError = vi.spyOn(notify, "error");

    for (const status of [500, 0]) {
      await runFailingQuery(new ApiError("Server error", status), SHOWS_OWN_ERROR_META);
    }
    expect(showError).not.toHaveBeenCalled();

    await runFailingQuery(new ApiError("Server error", 500));
    expect(showError).toHaveBeenCalledWith("Server error");
  });
});
