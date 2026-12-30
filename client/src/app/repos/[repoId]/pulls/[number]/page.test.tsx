import { describe, it, expect, afterEach, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { createQueryClient } from "@/lib/providers";
import { notify } from "@/lib/toast";
import { createBlast, createHistory } from "@/test/blast";
import { getMessage } from "@/test/render";
import PRDetailPage from "./page";

let searchString = "";
vi.mock("next/navigation", () => ({
  useParams: () => ({ repoId: "r1", number: "482" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/repos/r1/pulls/482",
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

/** The answers of the Blast Radius card, which every visit of the Overview tab asks for. */
const BLAST_ANSWERS = {
  "/pulls/pr-1/blast": createBlast(),
  "/pulls/pr-1/history": createHistory(),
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
      ...BLAST_ANSWERS,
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
function renderPage(queryClient = createQueryClient()) {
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
    leave: view.unmount,
    openTab: (tab: string) => {
      searchString = `tab=${tab}`;
      view.rerender(buildTree());
    },
  };
}

describe("PR page — the Blast Radius card", () => {
  it("sits between the intent and the description, and a failed map leaves the page usable", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      const path = new URL(url).pathname;
      const answers: Record<string, unknown> = {
        "/repos/r1/pulls": [PR],
        "/pulls/pr-1": PR,
        "/pulls/pr-1/intent": { intent: null, is_outdated: false, is_generating: false },
        "/pulls/pr-1/history": createHistory(),
      };
      const status = path === "/pulls/pr-1/blast" ? 500 : 200;

      return new Response(JSON.stringify(answers[path] ?? []), { status });
    });
    vi.spyOn(notify, "error").mockImplementation(() => {});
    renderPage();

    const card = await screen.findByRole("region", { name: getMessage("blast.title") });
    const intent = await screen.findByText(getMessage("brief.intentCard.notGeneratedTitle"));
    const description = screen.getByText("Why");

    expect(intent.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The app's query client retries once before the map fails.
    expect(await screen.findByText(getMessage("blast.loadFailed"), {}, { timeout: 4_000 })).toBeInTheDocument();
    expect(description).toBeInTheDocument();
  });
});

describe("PR page — the alert of a failed rebuild", () => {
  const MINUTE = 60_000;
  const FAILURE = "The rebuild failed: the code couldn't be downloaded.";

  /** Serves the page; every rebuild fails with `download_failed`. */
  function stubFailingRebuild() {
    vi.stubGlobal("fetch", async (url: string) => {
      const path = new URL(url).pathname;
      const answers: Record<string, unknown> = {
        ...BLAST_ANSWERS,
        "/repos/r1/pulls": [PR],
        "/pulls/pr-1": PR,
        "/pulls/pr-1/intent": { intent: null, is_outdated: false, is_generating: false },
        "/repos/r1/resync": { status: "accepted", jobId: "job-1" },
        "/repos/r1/index-state": {
          updatedAt: "2026-01-01T00:00:00Z",
          resync: { id: "job-1", state: "failed", reason: "download_failed" },
        },
      };

      return new Response(JSON.stringify(answers[path] ?? []), { status: 200 });
    });
  }

  async function advance(ms: number) {
    await act(() => vi.advanceTimersByTimeAsync(ms));
    await act(() => vi.advanceTimersByTimeAsync(10));
  }

  function getCard() {
    return within(screen.getByRole("region", { name: getMessage("blast.title") }));
  }

  /** Opens the page and runs a rebuild until its alert shows. From there the timers are fake. */
  async function failRebuild() {
    stubFailingRebuild();
    const queryClient = createQueryClient();
    const page = renderPage(queryClient);
    const button = await screen.findByRole("button", { name: getMessage("blast.rebuild.button") });
    vi.useFakeTimers();

    fireEvent.click(button);
    await advance(2_100);

    expect(getCard().getByRole("alert")).toHaveTextContent(FAILURE);

    return { page, queryClient };
  }

  it("keeps the alert while the user is on another tab for more than 5 minutes", async () => {
    const { page } = await failRebuild();

    page.openTab("findings");
    await advance(6 * MINUTE);
    expect(screen.queryByRole("region", { name: getMessage("blast.title") })).not.toBeInTheDocument();

    page.openTab("overview");
    await advance(100);

    expect(getCard().getByRole("alert")).toHaveTextContent(FAILURE);
  });

  it.each<[string, number, boolean]>([
    ["keeps the alert for a user who comes back after 4 minutes", 4 * MINUTE, true],
    ["drops the alert 5 minutes after the user left the PR page", 5 * MINUTE + 1_000, false],
  ])("%s", async (_name, awayMs, hasAlert) => {
    const { page, queryClient } = await failRebuild();

    page.leave();
    await advance(awayMs);
    renderPage(queryClient);
    await advance(100);

    expect(getCard().getByRole("button", { name: getMessage("blast.rebuild.button") })).toBeInTheDocument();
    expect(getCard().queryAllByRole("alert")).toHaveLength(hasAlert ? 1 : 0);
  });
});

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
        ...BLAST_ANSWERS,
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
        ...BLAST_ANSWERS,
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

describe("PR page — Files changed when the last run ends", () => {
  const OLD_PR = {
    ...PR,
    files_count: 1,
    files: [{ path: "src/old.ts", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+old code" }],
  };
  const NEW_PR = {
    ...PR,
    head_sha: "def5678",
    files_count: 2,
    files: [...OLD_PR.files, { path: "src/new.ts", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+new code" }],
  };
  const REVIEW = {
    id: "review-1",
    pr_id: "pr-1",
    agent_id: "a1",
    run_id: "run-1",
    kind: "review",
    verdict: "comment",
    summary: null,
    score: null,
    model: null,
    created_at: "2026-12-01T00:00:00Z",
    is_latest_round: true,
    findings: [
      {
        id: "f1",
        review_id: "review-1",
        severity: "CRITICAL",
        category: "bug",
        title: "Fresh finding",
        file: "src/old.ts",
        start_line: 1,
        end_line: 1,
        rationale: "why",
        confidence: 0.9,
        accepted_at: null,
        dismissed_at: null,
      },
    ],
  };

  function createSmartDiff(coreFiles: string[], testFiles: string[]) {
    const createFiles = (paths: string[]) => {
      return paths.map((path) => {
        return { path, additions: 1, deletions: 0, finding_lines: [] };
      });
    };

    return {
      groups: [
        { role: "core", files: createFiles(coreFiles) },
        { role: "tests", files: createFiles(testFiles) },
      ],
      split_suggestion: { too_big: false, total_lines: 1, proposed_splits: [] },
    };
  }

  it("shows the new cards, counters, files and groups without a page reload", async () => {
    // Only the poll of the active runs uses an interval; timeouts stay real.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let hasEnded = false;
    let releaseGroups = () => {};
    const newGroups = new Promise<void>((resolve) => {
      releaseGroups = resolve;
    });
    vi.stubGlobal("fetch", async (url: string) => {
      const path = new URL(url).pathname;

      if (path === "/pulls/pr-1/smart-diff" && hasEnded) {
        await newGroups;
      }

      const answers: Record<string, unknown> = {
        "/repos/r1/pulls": [PR],
        "/pulls/pr-1": hasEnded ? NEW_PR : OLD_PR,
        "/pulls/pr-1/reviews": hasEnded ? [REVIEW] : [],
        "/pulls/pr-1/runs/active": hasEnded ? [] : [{ run_id: "run-1" }],
        "/pulls/pr-1/smart-diff": hasEnded
          ? createSmartDiff(["src/old.ts"], ["src/new.ts"])
          : createSmartDiff(["src/old.ts"], []),
      };

      return new Response(JSON.stringify(answers[path] ?? []), { status: 200 });
    });
    vi.stubGlobal("EventSource", FakeEventSource);
    searchString = "tab=diff";
    renderPage();
    await screen.findByText(getMessage("prReview.smartDiff.noReview"));
    await screen.findByRole("button", { name: /^Core logic/ });
    expect(screen.queryByText("Fresh finding")).not.toBeInTheDocument();

    hasEnded = true;
    await act(() => vi.advanceTimersByTimeAsync(4_500));

    expect(await screen.findByText("Fresh finding")).toBeInTheDocument();
    expect(screen.getByText("1 file with findings")).toBeInTheDocument();
    expect(screen.queryByText(getMessage("prReview.smartDiff.noReview"))).not.toBeInTheDocument();
    // The old groups stay until the new ones arrive; the file they don't know goes to core.
    expect(await screen.findByText("src/new.ts")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Core logic/ })).toHaveTextContent("2 files");
    expect(screen.getByRole("button", { name: /^Tests/ })).toHaveTextContent("0 files");

    releaseGroups();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Tests/ })).toHaveTextContent("1 file");
    });
    expect(screen.getByRole("button", { name: /^Core logic/ })).toHaveTextContent("1 file");
  });
});
