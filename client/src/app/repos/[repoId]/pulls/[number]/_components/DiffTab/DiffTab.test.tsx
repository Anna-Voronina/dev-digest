import { describe, it, expect, afterEach, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { FindingRecord, PrFile, PrReviewComment, ReviewRecord, SmartDiffRole } from "@devdigest/shared";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { createQueryClient } from "@/lib/providers";
import { notify } from "@/lib/toast";
import { getMessage, renderWithProviders } from "@/test/render";
import { DiffTab } from "./DiffTab";

/** The URL's query string; `replace` updates it and re-renders, as the router does. */
const navigation = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    search: "",
    replaced: [] as string[],
    listeners,
    replace(url: string) {
      state.replaced.push(url);
      state.search = url.split("?")[1] ?? "";
      listeners.forEach((listener) => {
        listener();
      });
    },
  };

  return state;
});

vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");

  return {
    usePathname: () => "/repos/r1/pulls/482",
    useRouter: () => ({ push: vi.fn(), replace: navigation.replace }),
    useSearchParams: () => {
      const search = useSyncExternalStore(
        (listener: () => void) => {
          navigation.listeners.add(listener);
          return () => {
            navigation.listeners.delete(listener);
          };
        },
        () => navigation.search,
      );

      return new URLSearchParams(search);
    },
  };
});

afterEach(() => {
  cleanup();
  navigation.search = "";
  navigation.replaced = [];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createPatch(path: string): string {
  return `@@ -1,3 +1,3 @@\n+${path} line 1\n+${path} line 2\n+${path} line 3`;
}

function createFile(path: string, additions = 3): PrFile {
  return { path, additions, deletions: 0, patch: createPatch(path) };
}

// GitHub's order, on purpose not sorted by path.
const FILES: PrFile[] = [
  createFile("src/z.ts"),
  createFile("pnpm-lock.yaml"),
  createFile("src/a.ts"),
  createFile("src/a.test.ts"),
  createFile("src/big.ts", 201),
  createFile("README.md"),
];

const ROLES: Record<string, SmartDiffRole> = {
  "src/z.ts": "core",
  "src/a.ts": "core",
  "src/big.ts": "core",
  "src/a.test.ts": "tests",
  "README.md": "docs",
  "pnpm-lock.yaml": "boilerplate",
};

/** The server's answer: all five groups, files sorted by path. No file is wiring. */
function createSmartDiff(paths: string[]) {
  const roles: SmartDiffRole[] = ["core", "tests", "wiring", "docs", "boilerplate"];

  return {
    groups: roles.map((role) => {
      return {
        role,
        files: [...paths]
          .sort()
          .filter((path) => {
            return ROLES[path] === role;
          })
          .map((path) => {
            return { path, additions: 3, deletions: 0, finding_lines: [] };
          }),
      };
    }),
    split_suggestion: { too_big: false, total_lines: 0, proposed_splits: [] },
  };
}

function createFinding(id: string, overrides: Partial<FindingRecord> = {}): FindingRecord {
  return {
    id,
    review_id: "review-1",
    severity: "WARNING",
    category: "bug",
    title: `Title ${id}`,
    file: "src/z.ts",
    start_line: 2,
    end_line: 2,
    rationale: `Why ${id}`,
    confidence: 0.9,
    accepted_at: null,
    dismissed_at: null,
    ...overrides,
  };
}

function createReview(id: string, findings: FindingRecord[], isLatestRound = true): ReviewRecord {
  return {
    id,
    pr_id: "pr-1",
    agent_id: id,
    run_id: null,
    kind: "review",
    verdict: null,
    summary: null,
    score: null,
    model: null,
    created_at: "2026-12-01T00:00:00Z",
    is_latest_round: isLatestRound,
    findings,
  };
}

function createComment(id: number, line: number | null, body: string): PrReviewComment {
  return {
    id,
    path: "src/z.ts",
    line,
    original_line: line,
    side: "RIGHT",
    body,
    user: "octocat",
    created_at: "2026-12-01T00:00:00Z",
    html_url: "https://github.com/acme/api/pull/1",
    in_reply_to_id: null,
    is_outdated: line === null,
  };
}

/** Two files with active findings (five in all) in core and one in docs. */
function createFindings(): FindingRecord[] {
  return [
    createFinding("z-suggestion", { severity: "SUGGESTION" }),
    createFinding("z-critical", { severity: "CRITICAL", end_line: 3 }),
    createFinding("z-warning"),
    createFinding("z-outside", { start_line: 90, end_line: 90 }),
    createFinding("a-warning", { file: "src/a.ts", start_line: 1, end_line: 1 }),
    createFinding("readme", { file: "README.md", start_line: 1, end_line: 1 }),
    createFinding("removed", { file: "src/removed.ts" }),
  ];
}

interface IServerOptions {
  findings?: FindingRecord[];
  reviews?: ReviewRecord[];
  comments?: PrReviewComment[];
  smartDiffPaths?: string[];
}

/** A fake API. A test changes `server` between requests to fail or delay one of them. */
function stubApi({ findings = [], reviews, comments = [], smartDiffPaths }: IServerOptions = {}) {
  const server = {
    reviews: reviews ?? [createReview("review-1", findings)],
    comments,
    failing: new Set<string>(),
    delayed: new Map<string, Promise<void>>(),
    requests: [] as string[],
  };

  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const request = `${init?.method ?? "GET"} ${path}`;
    server.requests.push(request);
    await server.delayed.get(path);

    if (server.failing.has(path)) {
      return new Response(JSON.stringify({ error: { message: "Server broke" } }), { status: 500 });
    }

    const action = path.match(/^\/findings\/([^/]+)\/(accept|dismiss)$/);
    if (action) {
      const [, findingId, verb] = action;
      const decidedAt = "2026-12-03T00:00:00Z";
      server.reviews = server.reviews.map((review) => {
        return {
          ...review,
          findings: review.findings.map((finding) => {
            if (finding.id !== findingId) {
              return finding;
            }

            return verb === "accept" ? { ...finding, accepted_at: decidedAt } : { ...finding, dismissed_at: decidedAt };
          }),
        };
      });

      return new Response(JSON.stringify({ finding: {} }), { status: 200 });
    }

    if (request === "POST /pulls/pr-1/comments") {
      const posted = createComment(99, 1, "Posted comment");
      server.comments = [...server.comments, posted];

      return new Response(JSON.stringify(posted), { status: 200 });
    }

    const answers: Record<string, unknown> = {
      "/pulls/pr-1/smart-diff": createSmartDiff(
        smartDiffPaths ??
          FILES.map((file) => {
            return file.path;
          }),
      ),
      "/pulls/pr-1/reviews": server.reviews,
      "/pulls/pr-1/comments": server.comments,
    };

    return new Response(JSON.stringify(answers[path]), { status: 200 });
  });

  return server;
}

function createTab(files: PrFile[] = FILES, headSha = "abc") {
  return (
    <DiffTab
      prId="pr-1"
      repoFullName="acme/api"
      headSha={headSha}
      filesCount={files.length}
      additions={247}
      deletions={38}
      files={files}
      canComment
      stickyTop={57}
    />
  );
}

function renderTab(files?: PrFile[]) {
  return renderWithProviders(createTab(files));
}

function findGroup(label: string): Promise<HTMLElement> {
  return screen.findByRole("button", { name: new RegExp(`^${label}`) });
}

function getGroup(label: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${label}`) });
}

/** The file cards' paths, in the order they show. */
function listShownPaths(): (string | null)[] {
  return screen.queryAllByText(/^[\w./-]+\.(ts|md|yaml|png)$/).map((element) => {
    return element.textContent;
  });
}

function getFileHeader(path: string): HTMLElement {
  return screen.getByText(path).parentElement!;
}

function getCard(id: string): HTMLElement {
  return screen.getByText(`Title ${id}`).closest<HTMLElement>("[data-finding-id]")!;
}

function queryDot(path: string): HTMLElement | null {
  return within(getFileHeader(path)).queryByRole("img", { name: getMessage("prReview.smartDiff.fileHasFindings") });
}

/** TanStack Query hands an answer to React in a 0 ms timer; two more always run after it. */
async function flushScheduledUpdates(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const HIDE = /^Hide comments/;
const SHOW = /^Show comments/;
const NO_REVIEW = () => getMessage("prReview.smartDiff.noReview");

describe("DiffTab — Smart order", () => {
  it("shows the five groups with their counts, docs and boilerplate closed and an empty group disabled", async () => {
    stubApi();
    renderTab();
    await findGroup("Core logic");

    const headings = screen.getAllByRole("heading", { level: 3 });
    const expected = [
      ["Core logic", "coreDescription", "3 files"],
      ["Tests", "testsDescription", "1 file"],
      ["Wiring", "wiringDescription", "0 files"],
      ["Docs", "docsDescription", "1 file"],
      ["Boilerplate", "boilerplateDescription", "1 file"],
    ];
    expect(headings).toHaveLength(expected.length);
    expected.forEach(([label, descriptionKey, count], index) => {
      const header = within(headings[index]!);

      expect(header.getByText(label!)).toBeInTheDocument();
      expect(header.getByText(getMessage(`prReview.smartDiff.${descriptionKey}`))).toBeInTheDocument();
      expect(header.getByText(count!)).toBeInTheDocument();
    });
    expect(screen.getByText(getMessage("prReview.smartDiff.smartOrderTitle"))).toBeInTheDocument();
    expect(screen.getByText(/^6 files ·/)).toHaveTextContent("6 files · +247 −38");
    expect(headings[0]!.closest(".sticky")).toHaveStyle({ top: "57px" });

    expect(getGroup("Core logic")).toHaveAttribute("aria-expanded", "true");
    expect(getGroup("Tests")).toHaveAttribute("aria-expanded", "true");
    expect(getGroup("Docs")).toHaveAttribute("aria-expanded", "false");
    expect(getGroup("Boilerplate")).toHaveAttribute("aria-expanded", "false");
    expect(getGroup("Wiring")).toBeDisabled();
    expect(getGroup("Wiring")).toHaveAttribute("aria-expanded", "false");

    // PR order inside a group, not the response's order by path.
    expect(listShownPaths()).toEqual(["src/z.ts", "src/a.ts", "src/big.ts", "src/a.test.ts"]);
    // Up to 200 changed lines start open.
    expect(screen.getByText("src/z.ts line 1")).toBeInTheDocument();
    expect(screen.queryByText("src/big.ts line 1")).not.toBeInTheDocument();

    fireEvent.click(getGroup("Boilerplate"));
    expect(screen.getByText("pnpm-lock.yaml")).toBeInTheDocument();

    fireEvent.click(getGroup("Core logic"));
    expect(screen.queryByText("src/z.ts")).not.toBeInTheDocument();
    fireEvent.click(getGroup("Core logic"));
    expect(screen.getByText("src/z.ts")).toBeInTheDocument();
  });

  it("puts a file the response doesn't know under core", async () => {
    stubApi({ smartDiffPaths: ["src/a.test.ts"] });
    renderTab();
    await findGroup("Core logic");

    expect(within(getGroup("Core logic")).getByText("5 files")).toBeInTheDocument();
    expect(screen.getByText("src/z.ts")).toBeInTheDocument();
    expect(screen.getByText("README.md")).toBeInTheDocument();
  });
});

describe("DiffTab — findings in the diff", () => {
  it("counts files with active findings on open and closed groups, and dots those files", async () => {
    stubApi({ findings: createFindings() });
    renderTab();
    await screen.findByText("Title z-critical");
    await findGroup("Core logic");

    const core = within(getGroup("Core logic"));
    expect(core.getByText("2 files with findings")).toBeInTheDocument();
    expect(core.getByText("2")).toBeInTheDocument();
    expect(getGroup("Docs")).toHaveAttribute("aria-expanded", "false");
    expect(within(getGroup("Docs")).getByText("1 file with findings")).toBeInTheDocument();
    expect(within(getGroup("Tests")).queryByText(/with findings/)).not.toBeInTheDocument();
    expect(within(getGroup("Boilerplate")).queryByText(/with findings/)).not.toBeInTheDocument();

    expect(queryDot("src/z.ts")).toBeInTheDocument();
    expect(queryDot("src/a.ts")).toBeInTheDocument();
    expect(queryDot("src/a.test.ts")).not.toBeInTheDocument();

    fireEvent.click(getGroup("Docs"));
    expect(queryDot("README.md")).toBeInTheDocument();
    expect(screen.getByText("Title readme")).toBeInTheDocument();
  });

  it("opens each finding under its start line, most severe first, and marks only that line", async () => {
    stubApi({
      reviews: [
        createReview("review-1", createFindings()),
        createReview("review-old", [createFinding("stale", { severity: "CRITICAL" })], false),
      ],
    });
    renderTab();
    await screen.findByText("Title z-critical");
    await findGroup("Core logic");

    const fileText = getFileHeader("src/z.ts").parentElement!.textContent!;
    const positions = [
      "src/z.ts line 2",
      "Title z-critical",
      "Title z-warning",
      "Title z-suggestion",
      "src/z.ts line 3",
      getMessage("prReview.smartDiff.unplacedFindings"),
      "Title z-outside",
    ].map((text) => {
      return fileText.indexOf(text);
    });
    expect(positions).not.toContain(-1);
    expect(positions).toEqual(
      [...positions].sort((first, second) => {
        return first - second;
      }),
    );
    // Cards start open, with the explanation.
    expect(screen.getByText("Why z-critical")).toBeInTheDocument();

    const getRow = (text: string) => {
      return screen.getByText(text).parentElement!;
    };
    expect(within(getRow("src/z.ts line 2")).getByText(getMessage("prReview.smartDiff.markBlocker"))).toBeInTheDocument();
    expect(within(getRow("src/a.ts line 1")).getByText(getMessage("prReview.smartDiff.markWarning"))).toBeInTheDocument();
    // `z-critical` covers lines 2-3: only its first line is marked.
    expect(getRow("src/z.ts line 3")).toHaveTextContent(/^3\+src\/z\.ts line 3$/);
    expect(screen.queryByText(getMessage("prReview.smartDiff.markSuggestion"))).not.toBeInTheDocument();

    expect(screen.queryByText("Title stale")).not.toBeInTheDocument();
    expect(screen.queryByText("Title removed")).not.toBeInTheDocument();
  });

  it("labels a suggestion, and collapses a card from its header", async () => {
    stubApi({ findings: [createFinding("only", { severity: "SUGGESTION" })] });
    renderTab();
    await screen.findByText("Title only");

    expect(screen.getByText(getMessage("prReview.smartDiff.markSuggestion"))).toBeInTheDocument();

    fireEvent.click(screen.getByText("Title only"));

    expect(screen.queryByText("Why only")).not.toBeInTheDocument();
    expect(screen.getByText("Title only")).toBeInTheDocument();
  });

  it("keeps a dismissed card, muted and collapsed, without dot, counter, bar or label", async () => {
    stubApi({ findings: [createFinding("old", { dismissed_at: "2026-12-02T00:00:00Z" })] });
    renderTab();
    await screen.findByText("Title old");
    await findGroup("Core logic");

    expect(within(getCard("old")).getByText(getMessage("prReview.finding.dismissed"))).toBeInTheDocument();
    expect(screen.queryByText("Why old")).not.toBeInTheDocument();
    expect(queryDot("src/z.ts")).not.toBeInTheDocument();
    expect(screen.queryByText(/with findings/)).not.toBeInTheDocument();
    expect(screen.queryByText(getMessage("prReview.smartDiff.markWarning"))).not.toBeInTheDocument();
    expect(screen.getByText("src/z.ts line 2").parentElement!.style.boxShadow).toBe("");
  });

  it("disables the buttons while saving, then drops dot, counter and label of a dismissed finding", async () => {
    const server = stubApi({ findings: [createFinding("only")] });
    let release = () => {};
    server.delayed.set(
      "/findings/only/dismiss",
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    renderTab();
    await screen.findByText("Title only");
    await findGroup("Core logic");
    expect(queryDot("src/z.ts")).toBeInTheDocument();
    expect(screen.getByText("1 file with findings")).toBeInTheDocument();

    const dismiss = screen.getByRole("button", { name: getMessage("prReview.finding.dismiss") });
    fireEvent.click(dismiss);

    await waitFor(() => {
      expect(dismiss).toBeDisabled();
    });
    expect(screen.getByRole("button", { name: getMessage("prReview.finding.accept") })).toBeDisabled();

    release();

    expect(await screen.findByText(getMessage("prReview.finding.dismissed"))).toBeInTheDocument();
    expect(screen.getByText("Title only")).toBeInTheDocument();
    expect(queryDot("src/z.ts")).not.toBeInTheDocument();
    expect(screen.queryByText(/with findings/)).not.toBeInTheDocument();
    expect(screen.queryByText(getMessage("prReview.smartDiff.markWarning"))).not.toBeInTheDocument();
  });

  it("keeps dot, counter and label of an accepted finding", async () => {
    stubApi({ findings: [createFinding("only")] });
    renderTab();
    await screen.findByText("Title only");
    await findGroup("Core logic");

    fireEvent.click(screen.getByRole("button", { name: getMessage("prReview.finding.accept") }));

    expect(await screen.findByText(getMessage("prReview.finding.accepted"))).toBeInTheDocument();
    expect(queryDot("src/z.ts")).toBeInTheDocument();
    expect(screen.getByText("1 file with findings")).toBeInTheDocument();
    expect(screen.getByText(getMessage("prReview.smartDiff.markWarning"))).toBeInTheDocument();
  });

  it("shows the error toast and changes nothing when the save fails", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    const server = stubApi({ findings: [createFinding("only")] });
    server.failing.add("/findings/only/dismiss");
    // The app's own client, which turns a failed mutation into a toast.
    render(
      <QueryClientProvider client={createQueryClient()}>
        <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
          {createTab()}
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    await screen.findByText("Title only");
    await findGroup("Core logic");

    fireEvent.click(screen.getByRole("button", { name: getMessage("prReview.finding.dismiss") }));

    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith("Server broke");
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: getMessage("prReview.finding.dismiss") })).toBeEnabled();
    });
    expect(screen.queryByText(getMessage("prReview.finding.dismissed"))).not.toBeInTheDocument();
    expect(queryDot("src/z.ts")).toBeInTheDocument();
    expect(screen.getByText("1 file with findings")).toBeInTheDocument();
  });
});

describe("DiffTab — all files of a group", () => {
  const expandCore = () => screen.getByRole("button", { name: "Expand all files in Core logic" });
  const collapseCore = () => screen.getByRole("button", { name: "Collapse all files in Core logic" });

  it("closes and opens all files of its group only, also long ones, and follows single files", async () => {
    stubApi();
    renderTab();
    await findGroup("Core logic");

    fireEvent.click(collapseCore());

    expect(screen.queryByText("src/z.ts line 1")).not.toBeInTheDocument();
    expect(screen.queryByText("src/a.ts line 1")).not.toBeInTheDocument();
    expect(screen.getByText("src/z.ts")).toBeInTheDocument();
    expect(screen.getByText("src/a.test.ts line 1")).toBeInTheDocument();

    fireEvent.click(expandCore());

    expect(screen.getByText("src/z.ts line 1")).toBeInTheDocument();
    expect(screen.getByText("src/big.ts line 1")).toBeInTheDocument();

    fireEvent.click(collapseCore());
    fireEvent.click(screen.getByText("src/a.ts"));

    expect(screen.getByText("src/a.ts line 1")).toBeInTheDocument();
    expect(collapseCore()).toBeInTheDocument();
  });

  it("opens a closed group with all its files, keeps closed files after reopening, and is disabled when empty", async () => {
    stubApi();
    renderTab();
    await findGroup("Core logic");

    fireEvent.click(screen.getByRole("button", { name: "Expand all files in Boilerplate" }));

    expect(getGroup("Boilerplate")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("pnpm-lock.yaml line 1")).toBeInTheDocument();

    fireEvent.click(collapseCore());
    fireEvent.click(getGroup("Core logic"));
    fireEvent.click(getGroup("Core logic"));

    expect(screen.getByText("src/z.ts")).toBeInTheDocument();
    expect(screen.queryByText("src/z.ts line 1")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand all files in Wiring" })).toBeDisabled();
  });

  it("scrolls back to the group only when closing its files while the header is stuck", async () => {
    let groupTop = 57;
    const scrolledElements: Element[] = [];

    // jsdom has no layout: a stuck header stays at 57px while its group moves up.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function getRect(this: Element) {
      return new DOMRect(0, this.classList.contains("sticky") ? 57 : groupTop, 0, 0);
    });
    // jsdom doesn't implement scrollIntoView, so there is nothing to spy on.
    Element.prototype.scrollIntoView = function recordScroll(this: Element) {
      scrolledElements.push(this);
    };
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    });

    stubApi();
    renderTab();
    const coreGroup = (await findGroup("Core logic")).closest(".sticky")!.parentElement!;

    fireEvent.click(collapseCore());
    expect(scrolledElements).toEqual([]);

    groupTop = -300;
    fireEvent.click(expandCore());
    expect(scrolledElements).toEqual([]);

    fireEvent.click(collapseCore());
    expect(scrolledElements).toEqual([coreGroup]);
    expect(coreGroup).toHaveStyle({ scrollMarginTop: "57px" });
  });
});

describe("DiffTab — file order", () => {
  it("shows one list in the PR's order for ?order=original, keeping dots, marks and cards", async () => {
    navigation.search = "tab=diff&order=original";
    const server = stubApi({ findings: [createFinding("only")] });
    renderTab();
    await screen.findByText("Title only");

    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
    expect(listShownPaths()).toEqual(
      FILES.map((file) => {
        return file.path;
      }),
    );
    expect(screen.getByText(/^6 files ·/)).toHaveTextContent("6 files · +247 −38");
    expect(queryDot("src/z.ts")).toBeInTheDocument();
    expect(screen.getByText(getMessage("prReview.smartDiff.markWarning"))).toBeInTheDocument();
    expect(server.requests).not.toContain("GET /pulls/pr-1/smart-diff");

    fireEvent.click(screen.getByRole("button", { name: getMessage("prReview.smartDiff.smartOrder") }));

    expect(await findGroup("Core logic")).toBeInTheDocument();
    expect(screen.getByText(getMessage("prReview.smartDiff.smartOrderTitle"))).toBeInTheDocument();
    expect(navigation.replaced).toEqual(["/repos/r1/pulls/482?tab=diff"]);

    fireEvent.click(screen.getByRole("button", { name: getMessage("prReview.smartDiff.originalOrder") }));

    expect(navigation.replaced[1]).toBe("/repos/r1/pulls/482?tab=diff&order=original");
    expect(screen.getByText(getMessage("prReview.smartDiff.originalOrderTitle"))).toBeInTheDocument();
    expect(screen.queryByText(getMessage("prReview.smartDiff.smartOrderTitle"))).not.toBeInTheDocument();
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
  });

  it("opens in Smart order for an unknown ?order", async () => {
    navigation.search = "order=sideways";
    stubApi();
    renderTab();

    expect(await findGroup("Core logic")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: getMessage("prReview.smartDiff.smartOrder") })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: getMessage("prReview.smartDiff.originalOrder") })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});

describe("DiffTab — loading and errors", () => {
  it("shows a placeholder, then the plain list with a message, and groups after Try again", async () => {
    const server = stubApi({ findings: [createFinding("only")] });
    let release = () => {};
    server.delayed.set(
      "/pulls/pr-1/smart-diff",
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    server.failing.add("/pulls/pr-1/smart-diff");
    const { container } = renderTab();

    // The controls stay while the groups load.
    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: getMessage("prReview.smartDiff.originalOrder") })).toBeInTheDocument();
    expect(screen.queryByText("src/z.ts")).not.toBeInTheDocument();

    release();

    expect(await screen.findByRole("alert")).toHaveTextContent(getMessage("prReview.smartDiff.groupsFailed"));
    expect(container.querySelector('[aria-busy="true"]')).not.toBeInTheDocument();
    expect(listShownPaths()).toEqual(
      FILES.map((file) => {
        return file.path;
      }),
    );
    expect(await screen.findByText("Title only")).toBeInTheDocument();

    server.failing.clear();
    fireEvent.click(screen.getByRole("button", { name: getMessage("prReview.smartDiff.tryAgain") }));

    expect(await findGroup("Core logic")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says that the findings failed to load, keeps files and groups, and retries", async () => {
    const server = stubApi({ findings: [createFinding("only")] });
    server.failing.add("/pulls/pr-1/reviews");
    renderTab();

    expect(await screen.findByRole("alert")).toHaveTextContent(getMessage("prReview.smartDiff.findingsFailed"));
    expect(await findGroup("Core logic")).toBeInTheDocument();
    expect(screen.getByText("src/z.ts")).toBeInTheDocument();
    expect(screen.queryByText(NO_REVIEW())).not.toBeInTheDocument();

    server.failing.clear();
    fireEvent.click(screen.getByRole("button", { name: getMessage("prReview.smartDiff.tryAgain") }));

    expect(await screen.findByText("Title only")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the findings without a message when a later reload fails", async () => {
    const server = stubApi({ findings: [createFinding("only")] });
    renderTab();
    await screen.findByText("Title only");

    server.failing.add("/pulls/pr-1/reviews");
    fireEvent.click(screen.getByRole("button", { name: getMessage("prReview.finding.accept") }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: getMessage("prReview.finding.accept") })).toBeEnabled();
      expect(
        server.requests.filter((request) => {
          return request === "GET /pulls/pr-1/reviews";
        }),
      ).toHaveLength(2);
    });
    // Let the failed answer reach the component.
    await flushScheduledUpdates();

    expect(screen.getByText("Title only")).toBeInTheDocument();
    expect(screen.queryByText(getMessage("prReview.smartDiff.findingsFailed"))).not.toBeInTheDocument();
  });

  it("shows the no-changed-files message for a PR without files, without groups or an order switch", async () => {
    const server = stubApi({ reviews: [] });
    renderTab([]);
    await waitFor(() => {
      expect(server.requests).toContain("GET /pulls/pr-1/reviews");
    });
    await flushScheduledUpdates();

    expect(screen.getByText(getMessage("shell.diffViewer.noChangedFiles"))).toBeInTheDocument();
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
    expect(screen.queryByRole("group", { name: getMessage("prReview.smartDiff.orderLabel") })).not.toBeInTheDocument();
    expect(screen.queryByText(NO_REVIEW())).not.toBeInTheDocument();
    expect(server.requests).not.toContain("GET /pulls/pr-1/smart-diff");
  });
});

describe("DiffTab — before and after the first review", () => {
  it("says that there is no completed review only once the reviews are loaded", async () => {
    const server = stubApi({ reviews: [] });
    let release = () => {};
    server.delayed.set(
      "/pulls/pr-1/reviews",
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    renderTab();
    await findGroup("Core logic");
    expect(screen.queryByText(NO_REVIEW())).not.toBeInTheDocument();

    release();

    expect(await screen.findByText(NO_REVIEW())).toBeInTheDocument();
    expect(screen.queryByText(/with findings/)).not.toBeInTheDocument();
  });

  it("drops the line after a review without findings, and shows no counters", async () => {
    const server = stubApi({ findings: [] });
    renderTab();
    await findGroup("Core logic");
    await waitFor(() => {
      expect(server.requests).toContain("GET /pulls/pr-1/reviews");
    });
    await flushScheduledUpdates();

    expect(screen.queryByText(NO_REVIEW())).not.toBeInTheDocument();
    expect(screen.queryByText(/with findings/)).not.toBeInTheDocument();
    // Without comments or cards there is nothing to switch.
    expect(screen.queryByRole("button", { name: HIDE })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: SHOW })).not.toBeInTheDocument();
  });
});

describe("DiffTab — the comments switch", () => {
  it("starts on, counts comments and cards, and hides both with their end-of-file blocks", async () => {
    stubApi({
      findings: [
        createFinding("inline"),
        createFinding("outside", { start_line: 90, end_line: 90 }),
        createFinding("old", { dismissed_at: "2026-12-02T00:00:00Z" }),
      ],
      comments: [createComment(1, 1, "Inline comment"), createComment(2, null, "Outdated comment")],
    });
    renderTab();
    await findGroup("Core logic");
    await screen.findByText("Inline comment");

    expect(screen.getByRole("button", { name: "Hide comments (5)" })).toBeInTheDocument();
    expect(screen.getByText("Outdated comment")).toBeInTheDocument();
    expect(await screen.findByText("Title outside")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: HIDE }));

    for (const text of ["Inline comment", "Outdated comment", "Title inline", "Title outside", "Title old"]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
    expect(screen.queryByText(getMessage("prReview.smartDiff.unplacedFindings"))).not.toBeInTheDocument();
    expect(queryDot("src/z.ts")).toBeInTheDocument();
    expect(screen.getByText("1 file with findings")).toBeInTheDocument();
    expect(screen.getByText(getMessage("prReview.smartDiff.markWarning"))).toBeInTheDocument();
    expect(screen.getByText("src/z.ts line 2").parentElement!.style.boxShadow).not.toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Show comments (5)" }));

    expect(screen.getByText("Inline comment")).toBeInTheDocument();
    expect(screen.getByText("Title outside")).toBeInTheDocument();
  });

  it("appears with findings alone, and turns on again after a posted comment", async () => {
    stubApi({ findings: [createFinding("only")] });
    renderTab();
    await findGroup("Core logic");

    fireEvent.click(await screen.findByRole("button", { name: "Hide comments (1)" }));
    fireEvent.mouseEnter(screen.getByText("src/z.ts line 1").parentElement!.parentElement!);
    fireEvent.click(screen.getByRole("button", { name: "Add a comment on this line" }));
    fireEvent.change(screen.getByPlaceholderText(getMessage("shell.diffViewer.commentPlaceholder")), {
      target: { value: "Posted comment" },
    });
    fireEvent.click(screen.getByRole("button", { name: getMessage("shell.diffViewer.post") }));

    expect(await screen.findByRole("button", { name: "Hide comments (2)" })).toBeInTheDocument();
    expect(screen.getByText("Title only")).toBeInTheDocument();
    expect(screen.getByText("Posted comment")).toBeInTheDocument();
  });
});

describe("DiffTab — the switch and a changed PR", () => {
  it("keeps the comments switch off when the order changes", async () => {
    stubApi({ findings: [createFinding("only")] });
    renderTab();
    await findGroup("Core logic");
    fireEvent.click(await screen.findByRole("button", { name: HIDE }));

    for (const order of ["originalOrder", "smartOrder"]) {
      fireEvent.click(screen.getByRole("button", { name: getMessage(`prReview.smartDiff.${order}`) }));

      expect(screen.getByText("src/z.ts")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Show comments (1)" })).toBeInTheDocument();
      expect(screen.queryByText("Title only")).not.toBeInTheDocument();
    }
  });

  it.each([
    ["a new commit", FILES, "def"],
    ["another list of files", [...FILES, createFile("src/new.ts")], "abc"],
  ])("replaces the old groups with the message and the plain list when %s can't be grouped", async (_, files, headSha) => {
    const server = stubApi();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const buildTree = (tab: ReturnType<typeof createTab>) => {
      return (
        <QueryClientProvider client={queryClient}>
          <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
            {tab}
          </NextIntlClientProvider>
        </QueryClientProvider>
      );
    };
    const view = render(buildTree(createTab()));
    await findGroup("Core logic");

    server.failing.add("/pulls/pr-1/smart-diff");
    view.rerender(buildTree(createTab(files, headSha)));

    expect(await screen.findByRole("alert")).toHaveTextContent(getMessage("prReview.smartDiff.groupsFailed"));
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
    expect(listShownPaths()).toEqual(
      files.map((file) => {
        return file.path;
      }),
    );
  });
});

function queryComposer(): HTMLElement | null {
  return screen.queryByPlaceholderText(getMessage("shell.diffViewer.commentPlaceholder"));
}

function typeDraft(text: string) {
  fireEvent.change(queryComposer()!, { target: { value: text } });
}

function clickButton(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function switchOrderAndBack() {
  clickButton(getMessage("prReview.smartDiff.originalOrder"));
  clickButton(getMessage("prReview.smartDiff.smartOrder"));
}

function reopenGroup() {
  fireEvent.click(getGroup("Core logic"));
  expect(queryComposer()).not.toBeInTheDocument();
  fireEvent.click(getGroup("Core logic"));
}

function reopenFile() {
  fireEvent.click(screen.getByText("src/z.ts"));
  expect(queryComposer()).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("src/z.ts"));
}

const COMPOSERS = [
  {
    kind: "comment",
    openComposer() {
      fireEvent.mouseEnter(screen.getByText("src/z.ts line 1").parentElement!.parentElement!);
      clickButton("Add a comment on this line");
    },
  },
  {
    kind: "reply",
    openComposer() {
      clickButton(getMessage("shell.diffViewer.reply"));
    },
  },
];

describe.each(COMPOSERS)("DiffTab — an unsent $kind", ({ kind, openComposer }) => {
  const POST = () => getMessage("shell.diffViewer.post");

  /** The tab with one existing thread on line 2, and an open composer with a text. */
  async function writeDraft() {
    const server = stubApi({ comments: [createComment(1, 2, "Existing comment")] });
    renderTab();
    await findGroup("Core logic");
    await screen.findByText("Existing comment");
    openComposer();
    typeDraft("half a thought");

    return server;
  }

  function delayPost(server: ReturnType<typeof stubApi>) {
    let release = () => {};
    server.delayed.set(
      "/pulls/pr-1/comments",
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );

    return () => {
      release();
    };
  }

  function countPosts(server: ReturnType<typeof stubApi>): number {
    return server.requests.filter((request) => {
      return request === "POST /pulls/pr-1/comments";
    }).length;
  }

  it("stays through an order switch, a closed group and a closed file", async () => {
    await writeDraft();

    for (const rebuild of [switchOrderAndBack, reopenGroup, reopenFile]) {
      rebuild();

      // One composer only, with the text.
      expect(queryComposer()).toHaveValue("half a thought");
    }
  });

  it("stays when failed groups are loaded again", async () => {
    const server = stubApi({ comments: [createComment(1, 2, "Existing comment")] });
    server.failing.add("/pulls/pr-1/smart-diff");
    renderTab();
    await screen.findByRole("alert");
    await screen.findByText("Existing comment");
    openComposer();
    typeDraft("half a thought");

    server.failing.clear();
    clickButton(getMessage("prReview.smartDiff.tryAgain"));
    await findGroup("Core logic");

    expect(queryComposer()).toHaveValue("half a thought");
  });

  it.each(["cancel", "Escape"])("is removed by %s, also in a composer that was rebuilt", async (way) => {
    await writeDraft();
    const closeComposer = () => {
      if (way === "Escape") {
        fireEvent.keyDown(queryComposer()!, { key: "Escape" });
      } else {
        clickButton(getMessage("shell.diffViewer.cancel"));
      }
    };

    switchOrderAndBack();
    expect(queryComposer()).toHaveValue("half a thought");
    closeComposer();
    switchOrderAndBack();

    expect(queryComposer()).not.toBeInTheDocument();
    openComposer();
    expect(queryComposer()).toHaveValue("");
  });

  it("isn't reopened after the text was erased", async () => {
    await writeDraft();
    typeDraft("");

    switchOrderAndBack();

    expect(queryComposer()).not.toBeInTheDocument();
  });

  it("keeps the text of a failed post after a rebuild", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    const server = await writeDraft();
    server.failing.add("/pulls/pr-1/comments");

    clickButton(POST());
    await waitFor(() => {
      expect(toast).toHaveBeenCalledWith("Server broke");
    });
    switchOrderAndBack();

    expect(queryComposer()).toHaveValue("half a thought");
  });

  it("keeps the text when the post fails after the list was rebuilt", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    const server = await writeDraft();
    const release = delayPost(server);
    server.failing.add("/pulls/pr-1/comments");

    clickButton(POST());
    await waitFor(() => {
      expect(countPosts(server)).toBe(1);
    });
    switchOrderAndBack();
    release();
    await waitFor(() => {
      expect(toast).toHaveBeenCalled();
    });
    await flushScheduledUpdates();

    expect(queryComposer()).toHaveValue("half a thought");
  });

  it("is removed by a successful post", async () => {
    await writeDraft();

    clickButton(POST());

    await waitFor(() => {
      expect(queryComposer()).not.toBeInTheDocument();
    });
    switchOrderAndBack();
    expect(queryComposer()).not.toBeInTheDocument();
  });

  it("is removed when the post succeeds after the list was rebuilt", async () => {
    const server = await writeDraft();
    const release = delayPost(server);

    clickButton(POST());
    await waitFor(() => {
      expect(countPosts(server)).toBe(1);
    });
    switchOrderAndBack();
    expect(queryComposer()).toHaveValue("half a thought");

    release();

    await waitFor(() => {
      expect(queryComposer()).not.toBeInTheDocument();
    });
    switchOrderAndBack();
    expect(queryComposer()).not.toBeInTheDocument();
    expect(countPosts(server)).toBe(1);
  });

  if (kind === "reply") {
    it("stays while the comments are hidden and shown again", async () => {
      await writeDraft();

      fireEvent.click(screen.getByRole("button", { name: HIDE }));
      expect(queryComposer()).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: SHOW }));

      expect(queryComposer()).toHaveValue("half a thought");
    });
  }
});

describe("DiffTab — a jump to a file (AC-19)", () => {
  /** jsdom has no scrollIntoView. Returns the elements that were scrolled to. */
  function stubScroll(): Element[] {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function recordScroll(this: Element) {
      scrolled.push(this);
    };
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    });

    return scrolled;
  }

  function renderJumping() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onJumpDone = vi.fn();
    const buildTree = (jump: { path: string; line: number | null } | null) => {
      return (
        <QueryClientProvider client={queryClient}>
          <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
            <DiffTab
              prId="pr-1"
              repoFullName="acme/api"
              headSha="abc"
              filesCount={FILES.length}
              additions={247}
              deletions={38}
              files={FILES}
              stickyTop={57}
              jump={jump}
              onJumpDone={onJumpDone}
            />
          </NextIntlClientProvider>
        </QueryClientProvider>
      );
    };
    const jump = { path: "README.md", line: 2 };
    const view = render(buildTree(jump));

    return {
      onJumpDone,
      jumpAgain: () => {
        view.rerender(buildTree({ ...jump }));
      },
    };
  }

  function getTargetRow(): HTMLElement {
    return screen.getByText("README.md line 2").parentElement!;
  }

  it("waits for the groups, then opens the closed Docs group and scrolls to the line", async () => {
    const scrolled = stubScroll();
    const server = stubApi();
    let release = () => {};
    server.delayed.set(
      "/pulls/pr-1/smart-diff",
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    const tab = renderJumping();
    await flushScheduledUpdates();
    expect(scrolled).toEqual([]);
    expect(tab.onJumpDone).not.toHaveBeenCalled();

    release();

    await screen.findByText("README.md line 2");
    expect(getGroup("Docs")).toHaveAttribute("aria-expanded", "true");
    expect(getGroup("Boilerplate")).toHaveAttribute("aria-expanded", "false");
    expect(scrolled).toEqual([getTargetRow()]);
    expect(tab.onJumpDone).toHaveBeenCalledTimes(1);

    // The same item again, after the user closed the group.
    fireEvent.click(getGroup("Docs"));
    tab.jumpAgain();

    await waitFor(() => {
      expect(scrolled).toHaveLength(2);
    });
    expect(scrolled[1]).toBe(getTargetRow());
  });

  it.each(["when the groups can't be loaded", "in Original order"])("scrolls to the line %s", async (state) => {
    const scrolled = stubScroll();
    const server = stubApi();

    if (state === "in Original order") {
      navigation.search = "tab=diff&order=original";
    } else {
      server.failing.add("/pulls/pr-1/smart-diff");
    }

    const tab = renderJumping();

    await waitFor(() => {
      expect(tab.onJumpDone).toHaveBeenCalled();
    });
    expect(screen.queryAllByRole("heading", { level: 3 })).toEqual([]);
    expect(scrolled.at(-1)).toBe(getTargetRow());
  });
});
