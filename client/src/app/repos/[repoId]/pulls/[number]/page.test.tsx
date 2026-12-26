import { describe, it, expect, afterEach, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { createQueryClient } from "@/lib/providers";
import { notify } from "@/lib/toast";
import { getMessage } from "@/test/render";
import PRDetailPage from "./page";

let searchString = "";
vi.mock("next/navigation", () => ({
  useParams: () => ({ repoId: "r1", number: "482" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(searchString),
}));

// The app shell needs the whole app's providers; the page content is what's tested.
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => {
    return <>{children}</>;
  },
}));
vi.mock("../../../../../lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { full_name: "acme/payments-api" } }),
  useRepoNotFound: () => false,
}));

/** The live run stream; a test ends it by calling `onerror`, as the browser does when it closes. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: unknown = null;
  onerror: (() => void) | null = null;

  constructor() {
    FakeEventSource.instances.push(this);
  }

  addEventListener() {}

  close() {}
}

const PR = {
  id: "pr-1",
  number: 482,
  title: "Add rate limiting",
  author: "dev",
  branch: "feat/x",
  base: "main",
  head_sha: "abc1234",
  additions: 1,
  deletions: 0,
  files_count: 0,
  status: "open",
  body: "Why",
  files: [],
  commits: [],
};

afterEach(() => {
  cleanup();
  searchString = "";
  FakeEventSource.instances = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Serves the page's requests and returns a count of the intent reloads. */
function stubApi() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const answers: Record<string, unknown> = {
      "/repos/r1/pulls": [PR],
      "/pulls/pr-1": PR,
      "/pulls/pr-1/intent": { intent: null, is_outdated: false, is_generating: false },
      "/agents": [{ id: "a1", name: "Reviewer", enabled: true, model: "m" }],
      "/pulls/pr-1/review": init?.method === "POST" ? { runs: [{ run_id: "run-1" }], reviews: [] } : [],
    };

    return new Response(JSON.stringify(answers[path] ?? []), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("EventSource", FakeEventSource);

  return () => {
    return fetchMock.mock.calls.filter(([url]) => {
      return url.endsWith("/pulls/pr-1/intent");
    }).length;
  };
}

/** The page with the app's own query client, so cached data stays fresh unless something reloads it. */
function renderPage() {
  const queryClient = createQueryClient();
  const buildTree = () => {
    return (
      <QueryClientProvider client={queryClient}>
        <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
          <PRDetailPage />
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
  };
  const view = render(buildTree());

  return {
    openTab: (tab: string) => {
      searchString = `tab=${tab}`;
      view.rerender(buildTree());
    },
  };
}

describe("PR page — when a run starts", () => {
  it("reloads the intent", async () => {
    const countIntentRequests = stubApi();
    renderPage();
    await screen.findByText(getMessage("brief.intentCard.notGeneratedTitle"));
    expect(countIntentRequests()).toBe(1);

    fireEvent.click(await screen.findByRole("button", { name: getMessage("prReview.runReview.runReview") }));
    fireEvent.click(await screen.findByText(getMessage("prReview.runReview.runAll")));

    await waitFor(() => {
      expect(countIntentRequests()).toBe(2);
    });
  });
});

describe("PR page — the PR reloads after generating the intent", () => {
  const INTENT_STATE = { intent: null, is_outdated: false, is_generating: false };

  /** Serves the page; the PR answer comes from `readPr`, and `onPost` runs when an intent is generated. */
  function stubPr(readPr: () => Response, onPost: () => void) {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;

      if (init?.method === "POST") {
        onPost();
      }

      if (path === "/pulls/pr-1") {
        return readPr();
      }

      const answers: Record<string, unknown> = {
        "/repos/r1/pulls": [PR],
        "/pulls/pr-1/intent": INTENT_STATE,
      };

      return new Response(JSON.stringify(answers[path] ?? []), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
  }

  function respondPr(body: string): Response {
    return new Response(JSON.stringify({ ...PR, body }), { status: 200 });
  }

  it("shows the new description", async () => {
    let body = "Old description";
    stubPr(
      () => respondPr(body),
      () => {
        body = "New description";
      },
    );
    renderPage();
    await screen.findByText("Old description");

    fireEvent.click(await screen.findByRole("button", { name: getMessage("brief.intentCard.generate") }));

    expect(await screen.findByText("New description")).toBeInTheDocument();
    expect(screen.queryByText("Old description")).not.toBeInTheDocument();
  });

  it("keeps the page when the reload fails", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    let isBroken = false;
    stubPr(
      () => (isBroken ? new Response("{}", { status: 500 }) : respondPr("Old description")),
      () => {
        isBroken = true;
      },
    );
    renderPage();
    await screen.findByText("Old description");

    fireEvent.click(await screen.findByRole("button", { name: getMessage("brief.intentCard.generate") }));
    // The toast comes once the reload and its retry have failed.
    await waitFor(
      () => {
        expect(toast).toHaveBeenCalled();
      },
      { timeout: 4_000 },
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByText("Old description")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load this pull request")).not.toBeInTheDocument();
  });
});

describe("PR page — when the last run ends", () => {
  /** A PR with one active run. `endRun` changes what the server answers; `counts` holds requests by path. */
  function stubRunningPr() {
    let hasEnded = false;
    const counts: Record<string, number> = {};
    const fetchMock = vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      counts[path] = (counts[path] ?? 0) + 1;

      if (path === "/pulls/pr-1/runs/active" && hasEnded) {
        // The slowest answer, so the page renders the other new data first.
        await new Promise((resolve) => setTimeout(resolve, 200));
      }

      const answers: Record<string, unknown> = {
        "/repos/r1/pulls": [PR],
        "/pulls/pr-1": { ...PR, body: hasEnded ? "New description" : "Old description" },
        "/pulls/pr-1/intent": { intent: null, is_outdated: false, is_generating: false },
        "/pulls/pr-1/runs/active": hasEnded ? [] : [{ run_id: "run-1" }],
      };

      return new Response(JSON.stringify(answers[path] ?? []), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("EventSource", FakeEventSource);

    return {
      counts,
      endRun: () => {
        hasEnded = true;
      },
    };
  }

  it("reloads the PR also when the Overview tab is open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubRunningPr();
    renderPage();
    await screen.findByText("Old description");
    await waitFor(() => {
      expect(server.counts["/pulls/pr-1/runs/active"]).toBe(1);
    });

    server.endRun();
    await act(() => vi.advanceTimersByTimeAsync(4_500));

    expect(await screen.findByText("New description")).toBeInTheDocument();
  });

  it("reloads the PR, reviews and intent once when the live log closes", async () => {
    const server = stubRunningPr();
    const page = renderPage();
    await screen.findByText("Old description");
    page.openTab("findings");
    await waitFor(() => {
      expect(FakeEventSource.instances).toHaveLength(1);
    });

    server.endRun();
    act(() => {
      FakeEventSource.instances[0]!.onerror!();
    });
    await waitFor(() => {
      expect(server.counts["/pulls/pr-1/runs/active"]).toBeGreaterThan(1);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(server.counts["/pulls/pr-1"]).toBe(2);
    expect(server.counts["/pulls/pr-1/reviews"]).toBe(2);

    // The intent card isn't on this tab, so the intent reloads once it is shown again.
    page.openTab("overview");
    await waitFor(() => {
      expect(server.counts["/pulls/pr-1/intent"]).toBe(2);
    });
    expect(screen.getByText("New description")).toBeInTheDocument();
  });
});
