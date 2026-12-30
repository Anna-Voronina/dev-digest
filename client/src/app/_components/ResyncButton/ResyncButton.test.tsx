import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderWithProviders } from "@/test/render";
import { createBlast } from "@/test/blast";
import { REPO, respondError, respondJson, stubProjectApi, type IApiRequest } from "@/test/project-context";
import { useBlastRadius } from "@/domains/blast/queries";
import { useRepos } from "@/lib/hooks/core";
import { createQueryClient } from "@/lib/providers";
import { ToastProvider } from "@/lib/toast";
import { ResyncButton } from "./ResyncButton";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Stands for a Blast Radius map that was loaded on a PR page. */
function LoadedMap() {
  const { blast } = useBlastRadius("p1", "head1", ["a.ts"]);

  return <p>{blast ? `Map at ${blast.indexed_sha}` : "No map yet"}</p>;
}

/** Stands for the repository list, which the app's frame keeps loaded on every page. */
function LoadedRepos() {
  const { data: repos } = useRepos();

  return <p>{repos ? `Default branch ${repos[0]?.default_branch}` : "No repositories yet"}</p>;
}

interface IServer {
  /** How the next re-sync ends. */
  outcome: { state: "running" | "done" | "failed"; reason: string | null };
  isStartable: boolean;
  mapSha: string;
  isMapDown: boolean;
  isRepoListDown: boolean;
}

/** Moves the fake clock and lets the answers that are due arrive. */
async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

/** The app's query client, so that its rules for error toasts apply. */
async function renderButton() {
  const server: IServer = {
    outcome: { state: "done", reason: null },
    isStartable: true,
    mapSha: "old",
    isMapDown: false,
    isRepoListDown: false,
  };
  const api = stubProjectApi({
    override: (request: IApiRequest) => {
      if (request.path.endsWith("/resync")) {
        return respondJson(server.isStartable ? { status: "accepted", jobId: "job-1" } : { status: "accepted" });
      }

      if (request.path.endsWith("/index-state")) {
        return respondJson({ updatedAt: "2026-01-01T00:00:00Z", resync: { id: "job-1", ...server.outcome } });
      }

      if (request.path === "/pulls/p1/blast") {
        return server.isMapDown ? respondError("Map is down") : respondJson(createBlast({ indexed_sha: server.mapSha }));
      }

      if (request.path === "/repos" && server.isRepoListDown) {
        return respondError("Repository list is down");
      }

      return undefined;
    },
  });
  vi.useFakeTimers();
  renderWithProviders(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <ResyncButton repoId="r1" />
        <LoadedMap />
        <LoadedRepos />
      </ToastProvider>
    </QueryClientProvider>,
  );
  await advance(10);
  expect(screen.getByText("Map at old")).toBeInTheDocument();

  const countMapRequests = () => api.countRequests("GET", "/pulls/p1/blast");
  const countRepoListRequests = () => api.countRequests("GET", "/repos");

  return { api, server, countMapRequests, countRepoListRequests };
}

/** Presses "Re-sync" and waits past the next read of the index state and the reloads. */
async function resync() {
  fireEvent.click(screen.getByRole("button", { name: "Re-sync" }));
  await advance(10);
  await advance(2_000);
  await advance(100);
}

describe("ResyncButton — Blast Radius maps", () => {
  it.each([
    ["succeeds", { state: "done", reason: null }],
    ["fails only to build the index", { state: "failed", reason: "index_build_failed" }],
  ] as const)("reloads the loaded maps when the re-sync %s", async (_name, outcome) => {
    const { server, countMapRequests } = await renderButton();
    server.outcome = outcome;
    server.mapSha = "new";

    await resync();

    expect(screen.getByText("Map at new")).toBeInTheDocument();
    expect(countMapRequests()).toBe(2);
  });

  it.each([
    ["the download failed", { state: "failed", reason: "download_failed" }, true],
    ["the repository isn't cloned", { state: "failed", reason: "not_cloned" }, true],
    ["it couldn't be started", { state: "done", reason: null }, false],
  ] as const)("leaves the maps as they are when %s", async (_name, outcome, isStartable) => {
    const { server, countMapRequests } = await renderButton();
    server.outcome = outcome;
    server.isStartable = isStartable;
    server.mapSha = "new";

    await resync();

    // The re-sync has ended.
    expect(screen.getByRole("button", { name: "Re-sync" })).toBeEnabled();
    expect(countMapRequests()).toBe(1);
    expect(screen.getByText("Map at old")).toBeInTheDocument();

    server.outcome = { state: "done", reason: null };
    server.isStartable = true;
    await resync();

    expect(countMapRequests()).toBe(2);
    expect(screen.getByText("Map at new")).toBeInTheDocument();
  });

  it("reloads the maps once after 3 minutes without a result", async () => {
    const { server, countMapRequests } = await renderButton();
    server.outcome = { state: "running", reason: null };
    server.mapSha = "new";

    fireEvent.click(screen.getByRole("button", { name: "Re-sync" }));
    await advance(3 * 60_000 - 100);

    expect(countMapRequests()).toBe(1);

    await advance(200);
    await advance(10_000);

    expect(countMapRequests()).toBe(2);
    expect(screen.getByText("Map at new")).toBeInTheDocument();
  });

  it("shows a toast for a failed reload after a failed index build, but none after the time limit", async () => {
    const { server, countMapRequests } = await renderButton();
    server.outcome = { state: "running", reason: null };
    server.isMapDown = true;

    fireEvent.click(screen.getByRole("button", { name: "Re-sync" }));
    await advance(3 * 60_000);
    // The reload and its one retry have failed, and a toast would still be on screen.
    await advance(1_500);

    expect(countMapRequests()).toBe(3);
    expect(screen.queryByText("Map is down")).not.toBeInTheDocument();

    server.outcome = { state: "failed", reason: "index_build_failed" };
    await resync();
    await advance(1_500);

    expect(countMapRequests()).toBe(5);
    expect(screen.getByText("Map is down")).toBeInTheDocument();
  });
});

describe("ResyncButton — repository list", () => {
  it("reloads it once after 3 minutes without a result", async () => {
    const { api, server, countRepoListRequests } = await renderButton();
    server.outcome = { state: "running", reason: null };
    // The re-sync saved a new default branch, but its end was never seen.
    api.repos = [{ ...REPO, default_branch: "trunk" }];

    fireEvent.click(screen.getByRole("button", { name: "Re-sync" }));
    await advance(3 * 60_000 - 100);

    expect(countRepoListRequests()).toBe(1);
    expect(screen.getByText("Default branch develop")).toBeInTheDocument();

    await advance(200);
    await advance(10_000);

    expect(countRepoListRequests()).toBe(2);
    expect(screen.getByText("Default branch trunk")).toBeInTheDocument();
  });

  it("shows no toast for a failed reload after the time limit, but one after a re-sync that ended", async () => {
    const { server, countRepoListRequests } = await renderButton();
    server.outcome = { state: "running", reason: null };
    server.isRepoListDown = true;

    fireEvent.click(screen.getByRole("button", { name: "Re-sync" }));
    await advance(3 * 60_000);
    // The reload and its one retry have failed, and a toast would still be on screen.
    await advance(1_500);

    expect(countRepoListRequests()).toBe(3);
    expect(screen.queryByText("Repository list is down")).not.toBeInTheDocument();

    server.outcome = { state: "done", reason: null };
    await resync();
    await advance(1_500);

    expect(countRepoListRequests()).toBe(5);
    expect(screen.getByText("Repository list is down")).toBeInTheDocument();
  });
});
