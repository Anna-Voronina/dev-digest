import { describe, it, expect, afterEach, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { focusManager, onlineManager, QueryClientProvider } from "@tanstack/react-query";
import type { PrBriefRecord, PrBriefState } from "@devdigest/shared";
import { NextIntlClientProvider } from "next-intl";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { createQueryClient } from "@/lib/providers";
import { notify } from "@/lib/toast";
import { createBlast, createHistory } from "@/test/blast";
import { getMessage } from "@/test/render";
import PRDetailPage from "./page";

let searchString = "";
/** What the page pushed to the browser's history; a test then shows that address with `openTab`. */
const pushMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useParams: () => ({ repoId: "r1", number: "482" }),
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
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

describe("PR page — the PR Brief", () => {
  const FILES = [{ path: "src/old.ts", additions: 1, deletions: 0, patch: "@@ -0,0 +1,2 @@\n+old first\n+old second" }];
  const BRIEF_PR = { ...PR, files_count: 1, files: FILES };
  const NEW_FILE = { path: "src/new.ts", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+new code" };
  const FAILURE = "The model openrouter/m gave no usable answer.";
  const INTENT = {
    pr_id: "pr-1",
    summary: "The intent summary.",
    in_scope: [],
    out_of_scope: [],
    confidence: "high",
    sources: [],
    provider: "openrouter",
    model: "m",
    generated_at: "2000-01-01T00:00:00.000Z",
  };

  function createBrief(overrides: Partial<PrBriefRecord> = {}): PrBriefRecord {
    return {
      summary: "The first brief.",
      risks: [{ kind: "perf", title: "Slow", explanation: "Why slow.", severity: "low", file_refs: ["src/old.ts"] }],
      review_focus: [{ file: "src/new.ts", line: 1, reason: "Start here." }],
      risks_named: 1,
      review_focus_named: 1,
      gaps: [],
      map_files: [],
      head_sha: "abc1234",
      indexed_sha: null,
      provider: "openrouter",
      model: "m",
      tokens_in: 1,
      tokens_out: 1,
      cost_usd: 0.01,
      generated_at: "2000-01-01T00:00:00.000Z",
      ...overrides,
    };
  }

  function createDeferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((onResolve) => {
      resolve = onResolve;
    });

    return { promise, resolve };
  }

  function respond(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status });
  }

  function respondFailure(): Response {
    return respond({ error: { code: "external_service_error", message: FAILURE } }, 502);
  }

  /** A fake API; a test changes it between requests. */
  function stubBriefApi(brief: PrBriefRecord | null = null) {
    const server = {
      pr: BRIEF_PR as typeof PR | typeof BRIEF_PR,
      brief: { brief, is_outdated: false, is_generating: false } as PrBriefState,
      isIntentOutdated: false,
      /** Answers a generation. */
      post: async (): Promise<Response> => respondFailure(),
      /** Answers the PR; a test replaces it to delay or fail a reload. */
      readPr: async (): Promise<Response> => respond(server.pr),
      /** Every request, in order, as "GET /path". */
      requests: [] as string[],
      count: (request: string) => server.requests.filter((candidate) => candidate === request).length,
    };

    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const method = init?.method ?? "GET";
      server.requests.push(`${method} ${path}`);

      if (path === "/pulls/pr-1/brief") {
        return method === "POST" ? server.post() : respond(server.brief);
      }

      if (path === "/pulls/pr-1") {
        return server.readPr();
      }

      const answers: Record<string, unknown> = {
        ...BLAST_ANSWERS,
        "/repos/r1/pulls": [PR],
        "/pulls/pr-1/intent": { intent: INTENT, is_outdated: server.isIntentOutdated, is_generating: false },
        "/pulls/pr-1/smart-diff": {
          groups: [{ role: "core", files: [{ path: "src/old.ts", additions: 1, deletions: 0, finding_lines: [] }] }],
          split_suggestion: { too_big: false, total_lines: 1, proposed_splits: [] },
        },
      };

      return respond(answers[path] ?? []);
    });
    vi.stubGlobal("EventSource", FakeEventSource);

    return server;
  }

  /** jsdom has no scrollIntoView. Returns the text of the elements that were scrolled to. */
  function stubScroll(): string[] {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function recordScroll(this: Element) {
      scrolled.push(this.textContent ?? "");
    };

    return scrolled;
  }

  afterEach(() => {
    pushMock.mockReset();
    focusManager.setFocused(undefined);
    onlineManager.setOnline(true);
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  const getBriefCard = () => within(screen.getByRole("region", { name: "PR Brief" }));
  const findGenerate = () => screen.findByRole("button", { name: "Generate brief" });
  const findRefresh = () => screen.findByRole("button", { name: "Refresh brief" });
  const findFailure = () => screen.findByText(`Couldn't generate the brief: ${FAILURE}`);
  const getTab = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label}`) });

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("opens Files changed from a risk's file and from a Review focus item, at the line (AC-14, AC-18)", async () => {
    const scrolled = stubScroll();
    const server = stubBriefApi(createBrief({ review_focus: [{ file: "src/old.ts", line: 2, reason: "Start here." }] }));
    const page = renderPage();
    const risks = within(await screen.findByRole("region", { name: "Risk areas" }));

    fireEvent.click(await risks.findByRole("button", { name: "src/old.ts" }));

    expect(pushMock).toHaveBeenLastCalledWith("/repos/r1/pulls/482?tab=diff", { scroll: false });
    page.openTab("diff");
    await waitFor(() => {
      expect(scrolled).toHaveLength(1);
    });
    // Without a line: the file's header.
    expect(scrolled[0]).toContain("src/old.ts");
    expect(scrolled[0]).not.toContain("old second");

    page.openTab("overview");
    fireEvent.click(await screen.findByRole("button", { name: /Start here\./ }));
    page.openTab("diff");

    await waitFor(() => {
      expect(scrolled).toHaveLength(2);
    });
    expect(scrolled[1]).toBe("2+old second");
    expect(server.count("POST /pulls/pr-1/brief")).toBe(0);
  });

  it("forgets a jump that is still waiting when the user picks a tab", async () => {
    const scrolled = stubScroll();
    stubBriefApi(createBrief({ review_focus: [{ file: "src/old.ts", line: 2, reason: "Start here." }] }));
    const page = renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Start here\./ }));
    fireEvent.click(getTab("Files changed"));
    page.openTab("diff");

    expect(await screen.findByText("old second")).toBeInTheDocument();
    await settle();
    expect(scrolled).toEqual([]);
  });

  it("shows the refreshed PR after a generation (AC-22)", async () => {
    const server = stubBriefApi();
    server.post = async () => {
      server.pr = { ...BRIEF_PR, body: "New description" };
      server.brief = { brief: createBrief(), is_outdated: false, is_generating: false };

      return respond(server.brief);
    };
    renderPage();
    await screen.findByText("Why");

    fireEvent.click(await findGenerate());

    expect(await screen.findByText("New description")).toBeInTheDocument();
    expect(screen.getByText("The first brief.")).toBeInTheDocument();
  });

  it("reloads the brief when the page gets a new commit, and shows it as outdated (AC-43)", async () => {
    const server = stubBriefApi(createBrief());
    const queryClient = createQueryClient();
    renderPage(queryClient);
    await screen.findByText("The first brief.");
    expect(server.count("GET /pulls/pr-1/brief")).toBe(1);

    server.pr = { ...BRIEF_PR, head_sha: "def5678" };
    server.brief = { ...server.brief, is_outdated: true };
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["pull"] });
    });

    expect(await screen.findByText("The PR has changed since this brief was generated.")).toBeInTheDocument();
  });

  it("reads the state again when the user comes back to the window (AC-25)", async () => {
    const server = stubBriefApi();
    renderPage();
    await findGenerate();

    server.brief = { brief: null, is_outdated: false, is_generating: true };
    act(() => {
      focusManager.setFocused(false);
    });
    act(() => {
      focusManager.setFocused(true);
    });

    expect(await screen.findByRole("button", { name: /Generating the brief…/ })).toBeDisabled();
  });

  it("keeps the old brief and the error over a change of the tab, until a new generation starts (AC-46)", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    const server = stubBriefApi(createBrief());
    const page = renderPage();

    fireEvent.click(await findRefresh());
    expect(await findFailure()).toBeInTheDocument();
    expect(screen.getByText("The first brief.")).toBeInTheDocument();
    expect(await findRefresh()).toBeEnabled();

    page.openTab("findings");
    page.openTab("overview");
    expect(await findFailure()).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();

    server.post = () => new Promise<Response>(() => {});
    fireEvent.click(await findRefresh());

    await waitFor(() => {
      expect(screen.queryByText(/Couldn't generate the brief/)).not.toBeInTheDocument();
    });
    expect(screen.getByText("The first brief.")).toBeInTheDocument();
  });

  it.each<[string, string | null, boolean]>([
    ["a brief generated after the failed request started", "2026-01-01T12:00:30.000Z", false],
    ["an older brief", "2026-01-01T11:00:00.000Z", true],
    ["a brief of the very moment it started", "2026-01-01T12:00:00.000Z", true],
    ["no brief", null, true],
  ])("after a failure, with %s on the page, keeps the error: %s %s (AC-46)", async (_case, generatedAt, isKept) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T12:00:00.000Z"));
    const server = stubBriefApi();
    server.post = async () => {
      server.brief = {
        brief: generatedAt ? createBrief({ generated_at: generatedAt }) : null,
        is_outdated: false,
        is_generating: false,
      };

      return respondFailure();
    };
    const page = renderPage();

    fireEvent.click(await findGenerate());
    await waitFor(() => {
      expect(server.count("GET /pulls/pr-1/brief")).toBe(2);
    });
    await settle();
    page.openTab("findings");
    page.openTab("overview");
    await settle();

    expect(screen.queryAllByText(`Couldn't generate the brief: ${FAILURE}`)).toHaveLength(isKept ? 1 : 0);
    expect(screen.queryAllByText("The first brief.")).toHaveLength(generatedAt ? 1 : 0);
  });

  it("names a missing key in the error (AC-47)", async () => {
    const server = stubBriefApi();
    server.post = async () => {
      return respond({ error: { code: "config_error", message: "OPENROUTER_API_KEY is not configured" } }, 500);
    };
    vi.spyOn(notify, "error").mockImplementation(() => {});
    renderPage();

    fireEvent.click(await findGenerate());

    expect(
      await screen.findByText("Couldn't generate the brief: OPENROUTER_API_KEY is not configured"),
    ).toBeInTheDocument();
    expect(getBriefCard().getByRole("button", { name: "Generate brief" })).toBeEnabled();
  });

  it.each(["a network error", "a 500"])(
    "reloads the PR and the intent once after %s, without a toast when they fail too",
    async (failure) => {
      const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
      const server = stubBriefApi(createBrief());
      server.post = async () => {
        if (failure === "a network error") {
          throw new TypeError("Failed to fetch");
        }

        return respond({ error: { message: "Internal error" } }, 500);
      };
      renderPage();
      const button = await findRefresh();
      await screen.findByText(INTENT.summary);
      server.readPr = async () => respond({ error: { message: "Down" } }, 502);

      fireEvent.click(button);

      // The reload of the PR is tried twice by the app's client, and then the intent's.
      await waitFor(
        () => {
          expect(server.count("GET /pulls/pr-1/intent")).toBe(2);
        },
        { timeout: 4_000 },
      );
      await settle();
      expect(server.count("GET /pulls/pr-1")).toBeGreaterThan(1);
      expect(screen.getByText(/^Couldn't generate the brief: /)).toBeInTheDocument();
      expect(await findRefresh()).toBeEnabled();
      expect(screen.getByText("The first brief.")).toBeInTheDocument();
      expect(toast).not.toHaveBeenCalled();
    },
  );

  it.each(["success", "failure"])(
    "reloads the intent only after the PR, after a %s, and frees the button meanwhile",
    async (outcome) => {
      const server = stubBriefApi(createBrief());
      if (outcome === "success") {
        server.post = async () => respond(server.brief);
      }
      renderPage();
      const button = await findRefresh();
      await screen.findByText(INTENT.summary);
      const held = createDeferred();
      server.readPr = async () => {
        await held.promise;

        return respond(server.pr);
      };

      fireEvent.click(button);

      await waitFor(() => {
        expect(server.count("GET /pulls/pr-1")).toBe(2);
      });
      await settle();
      expect(server.count("GET /pulls/pr-1/intent")).toBe(1);

      if (outcome === "failure") {
        expect(await findFailure()).toBeInTheDocument();
        expect(await findRefresh()).toBeEnabled();
      }

      held.resolve();

      await waitFor(() => {
        expect(server.count("GET /pulls/pr-1/intent")).toBe(2);
      });
      await settle();
      expect(server.count("GET /pulls/pr-1/intent")).toBe(2);
      expect(server.count("GET /pulls/pr-1")).toBe(2);
    },
  );

  it("toasts a failed reload of the PR after a successful generation", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    const server = stubBriefApi(createBrief());
    server.post = async () => respond(server.brief);
    renderPage();
    const button = await findRefresh();
    server.readPr = async () => respond({ error: { message: "Down" } }, 502);

    fireEvent.click(button);

    await waitFor(
      () => {
        expect(toast).toHaveBeenCalled();
      },
      { timeout: 4_000 },
    );
  });

  it("after a lost answer, can open a file of the refreshed PR and says that the intent is outdated (AC-61)", async () => {
    const server = stubBriefApi();
    server.post = async () => {
      server.pr = { ...BRIEF_PR, files_count: 2, files: [...FILES, NEW_FILE] };
      server.isIntentOutdated = true;
      server.brief = { brief: createBrief(), is_outdated: false, is_generating: false };

      throw new TypeError("Failed to fetch");
    };
    renderPage();

    fireEvent.click(await findGenerate());

    expect(await screen.findByText("The PR has changed since this intent was generated.")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /Start here\./ }));
    expect(pushMock).toHaveBeenCalledWith("/repos/r1/pulls/482?tab=diff", { scroll: false });
    expect(screen.queryByText("File not in this PR's diff")).not.toBeInTheDocument();
  });

  it("sends the request and shows its error without a network too (AC-46)", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => {});
    const server = stubBriefApi();
    renderPage();
    const button = await findGenerate();
    onlineManager.setOnline(false);

    fireEvent.click(button);

    expect(await findFailure()).toBeInTheDocument();
    expect(server.count("POST /pulls/pr-1/brief")).toBe(1);
  });

  it("shows the Intent and Blast Radius cards in every state of the brief (AC-2)", async () => {
    vi.spyOn(notify, "error").mockImplementation(() => {});
    const server = stubBriefApi();
    server.post = () => new Promise<Response>(() => {});
    renderPage();
    const expectBothCards = async () => {
      expect(await screen.findByText(INTENT.summary)).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "Blast Radius" })).toBeInTheDocument();
    };

    await findGenerate();
    await expectBothCards();

    fireEvent.click(await findGenerate());
    await screen.findByRole("button", { name: /Generating the brief…/ });
    await expectBothCards();

    cleanup();
    server.brief = { brief: createBrief(), is_outdated: true, is_generating: false };
    renderPage();
    await screen.findByText("The first brief.");
    await expectBothCards();
  });
});
