import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { BlastRadiusResponse, RepoResync, ResyncFailureReason } from "@devdigest/shared";
import { getBlastRadiusQueryOptions } from "@/domains/blast/queries";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { createQueryClient } from "@/lib/providers";
import { notify } from "@/lib/toast";
import { createBlast, createCaller, createHistory, createImpact } from "@/test/blast";
import { getMessage, renderWithProviders } from "@/test/render";
import { BlastRadiusCard } from "./BlastRadiusCard";
import { useRebuildIndex } from "./useRebuildIndex";

const COMPLETE = { files_total: 2, files_saved: 2, files_not_indexed: 0 };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function getBlastMessage(key: string): string {
  return getMessage(`blast.${key}`);
}

function respondJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** Serves the card's requests; `answerMap` may answer later. */
function stubApi(
  answerMap: () => Response | Promise<Response>,
  answerResync: () => Response | Promise<Response> = () => {
    return respondJson({ status: "accepted", jobId: "job-1" });
  },
) {
  const state: { updatedAt: string; resync: RepoResync } = {
    updatedAt: "2026-01-01T00:00:00Z",
    resync: { id: "job-1", state: "running", reason: null },
  };
  const fetchMock = vi.fn(async (url: string) => {
    const path = new URL(url).pathname;

    if (path.endsWith("/blast")) {
      return answerMap();
    }

    if (path.endsWith("/history")) {
      return respondJson(createHistory());
    }

    if (path.endsWith("/resync")) {
      return answerResync();
    }

    return respondJson(state);
  });
  vi.stubGlobal("fetch", fetchMock);

  return {
    state,
    countRequests: (suffix: string) => fetchMock.mock.calls.filter(([url]) => url.endsWith(suffix)).length,
  };
}

function stubMap(overrides: Partial<BlastRadiusResponse> = {}) {
  return stubApi(() => respondJson(createBlast(overrides)));
}

interface IOwnedCardProps {
  prId: string;
  headSha: string;
  paths: string[];
}

/** The card as the PR page renders it: the owner of the rebuild passes it in. */
function OwnedCard({ prId, headSha, paths }: IOwnedCardProps) {
  const rebuildIndex = useRebuildIndex("r1");

  return (
    <BlastRadiusCard
      prId={prId}
      repoFullName="acme/app"
      headSha={headSha}
      paths={paths}
      rebuildIndex={rebuildIndex}
    />
  );
}

function createCard(prId = "pr-1", headSha = "head", paths = ["src/sum.ts"]) {
  return <OwnedCard prId={prId} headSha={headSha} paths={paths} />;
}

/** The card with a query client that the test can read, and a way to swap the card. */
function renderWithClient(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const wrap = (card: React.ReactNode) => (
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
        {card}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(wrap(createCard()));

  return { queryClient, show: (card: React.ReactNode) => view.rerender(wrap(card)) };
}

/** The screen reader's text of the commit in the title row. */
function getCommitText(shortSha = "abc1234"): string {
  return `This map shows the code at commit ${shortSha}`;
}

function findCommitLine() {
  return screen.findByText(getCommitText());
}

function queryRebuildButton() {
  return screen.queryByRole("button", { name: getBlastMessage("rebuild.button") });
}

/** The header of the symbols without callers, with its count. */
function getUncalledHeader(count: number) {
  return screen.getByRole("button", { name: new RegExp(`^Symbols without callers\\s*${count}$`) });
}

/** The buttons of the symbol rows, by the symbol's name. */
function getRow(symbol: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${symbol}`) });
}

describe("BlastRadiusCard — loading and failures", () => {
  it("shows only the loading state until the first answer, then the commit and the button", async () => {
    let release: (response: Response) => void = () => {};
    stubApi(() => new Promise<Response>((resolve) => (release = resolve)));

    renderWithProviders(createCard());

    expect(screen.getByText(getBlastMessage("loading"))).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/commit/)).not.toBeInTheDocument();
    expect(queryRebuildButton()).not.toBeInTheDocument();

    await act(async () => release(respondJson(createBlast())));

    expect(await findCommitLine()).toBeInTheDocument();
    expect(queryRebuildButton()).toBeInTheDocument();
  });

  it("keeps the error and the focused button while a retry runs, and sends one request", async () => {
    let answer: () => Response | Promise<Response> = () => respondJson({}, 500);
    const api = stubApi(() => answer());
    renderWithProviders(createCard());
    const button = await screen.findByRole("button", { name: getBlastMessage("tryAgain") });
    expect(screen.queryByText(/commit/)).not.toBeInTheDocument();
    expect(queryRebuildButton()).not.toBeInTheDocument();

    let release: (response: Response) => void = () => {};
    answer = () => new Promise<Response>((resolve) => (release = resolve));
    button.focus();
    fireEvent.click(button);
    await vi.waitFor(() => {
      expect(button).toHaveAttribute("aria-disabled", "true");
    });
    fireEvent.click(button);

    expect(button).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(getBlastMessage("loadFailed"));
    expect(screen.queryByText(getBlastMessage("loading"))).not.toBeInTheDocument();

    await act(async () => release(respondJson({}, 500)));

    await vi.waitFor(() => {
      expect(button).toHaveAttribute("aria-disabled", "false");
    });
    expect(screen.getByRole("alert")).toHaveTextContent(getBlastMessage("loadFailed"));
    expect(api.countRequests("/blast")).toBe(2);

    answer = () => respondJson(createBlast());
    fireEvent.click(button);

    expect(await findCommitLine()).toBeInTheDocument();
    expect(screen.queryByText(getBlastMessage("loadFailed"))).not.toBeInTheDocument();
  });

  it("shows another PR's own loading state, not the retried error of the previous one", async () => {
    let answer: () => Response | Promise<Response> = () => respondJson({}, 500);
    stubApi(() => answer());
    const card = renderWithClient();
    const button = await screen.findByRole("button", { name: getBlastMessage("tryAgain") });
    answer = () => new Promise<Response>(() => {});
    fireEvent.click(button);

    card.show(createCard("pr-2"));

    expect(await screen.findByText(getBlastMessage("loading"))).toBeInTheDocument();
    expect(screen.queryByText(getBlastMessage("loadFailed"))).not.toBeInTheDocument();
  });
});

describe("BlastRadiusCard — a new commit or new files", () => {
  async function loadCard() {
    let answer: () => Response | Promise<Response> = () => respondJson(createBlast());
    const api = stubApi(() => answer());
    const card = renderWithClient();
    await findCommitLine();

    return {
      api,
      card,
      answerWith: (next: () => Response | Promise<Response>) => {
        answer = next;
      },
    };
  }

  it.each<[string, string, string[]]>([
    ["a new commit", "head-2", ["src/sum.ts"]],
    ["other files", "head", ["src/sum.ts", "src/new.ts"]],
  ])("keeps the old map and an open graph when the request of %s fails", async (_name, headSha, paths) => {
    const loaded = await loadCard();
    fireEvent.click(screen.getByRole("button", { name: getBlastMessage("view.graph") }));
    loaded.answerWith(() => respondJson({}, 500));

    loaded.card.show(createCard("pr-1", headSha, paths));

    const button = await screen.findByRole("button", { name: getBlastMessage("tryAgain") });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(getBlastMessage("loadFailed"));
    expect(screen.getByText(getCommitText())).toBeInTheDocument();
    expect(getRow("sum")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByText(getBlastMessage("loading"))).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    let release: (response: Response) => void = () => {};
    loaded.answerWith(() => new Promise<Response>((resolve) => (release = resolve)));
    button.focus();
    fireEvent.click(button);
    await vi.waitFor(() => {
      expect(button).toHaveAttribute("aria-disabled", "true");
    });
    expect(button).toHaveFocus();
    expect(getRow("sum")).toBeInTheDocument();

    await act(async () => release(respondJson(createBlast({ indexed_sha: "fff0000aaa" }))));

    expect(await screen.findByText(getCommitText("fff0000"))).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("never shows the map of another PR", async () => {
    const loaded = await loadCard();
    loaded.answerWith(() => respondJson({}, 500));

    loaded.card.show(createCard("pr-2"));

    expect(await screen.findByRole("button", { name: getBlastMessage("tryAgain") })).toBeInTheDocument();
    expect(screen.queryByText(getCommitText())).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^sum/ })).not.toBeInTheDocument();
  });

  it("asks for the prior PRs again for other paths, but not for another order", async () => {
    const loaded = await loadCard();
    loaded.card.show(createCard("pr-1", "head", ["src/a.ts", "src/b.ts"]));
    await vi.waitFor(() => {
      expect(loaded.api.countRequests("/history")).toBe(2);
    });
    await vi.waitFor(() => {
      expect(loaded.api.countRequests("/blast")).toBe(2);
    });

    loaded.card.show(createCard("pr-1", "head", ["src/b.ts", "src/a.ts"]));
    // Something to await: a new commit does send its requests.
    await act(async () => {});
    expect(loaded.api.countRequests("/history")).toBe(2);

    loaded.card.show(createCard("pr-1", "head-2", ["src/b.ts", "src/a.ts"]));
    await vi.waitFor(() => {
      expect(loaded.api.countRequests("/history")).toBe(3);
    });
  });
});

describe("BlastRadiusCard — the prior PRs fail", () => {
  it("keeps the map, and the Prior PRs block has its own error and retry", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      const isHistory = new URL(url).pathname.endsWith("/history");

      return isHistory ? respondJson({}, 502) : respondJson(createBlast());
    });
    renderWithProviders(createCard());
    await findCommitLine();

    fireEvent.click(screen.getByRole("button", { name: /^Prior PRs touching these files/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load prior PRs.");
    expect(screen.getByRole("button", { name: getBlastMessage("tryAgain") })).toBeInTheDocument();
    expect(screen.queryByText(getBlastMessage("loadFailed"))).not.toBeInTheDocument();
    expect(getRow("sum")).toBeInTheDocument();
    expect(screen.getByText("src/service.ts:3")).toBeInTheDocument();
  });
});

const SYMBOLS = [{ name: "sum", file: "src/sum.ts", kind: "function" }];

/** The three ways a map can be incomplete, each on its own, with the alert's title and line. */
const INCOMPLETE: [string, Partial<BlastRadiusResponse>, string, string][] = [
  [
    "a degraded index",
    { degraded: true, reason: "index_partial" },
    "Incomplete index",
    "The index is incomplete or out of date, so callers may be missing.",
  ],
  [
    "a file that isn't in the index",
    { coverage: { ...COMPLETE, files_not_indexed: 1 } },
    "The map may be incomplete",
    "1 changed code file isn't in the index.",
  ],
  [
    "unsaved PR files",
    { coverage: { ...COMPLETE, files_total: 5 } },
    "The map may be incomplete",
    "The map covers 2 of 5 changed files.",
  ],
];

describe("BlastRadiusCard — states", () => {
  it.each<[string, Partial<BlastRadiusResponse>, string]>([
    ["a PR without saved files", { downstream: [], coverage: { ...COMPLETE, files_saved: 0, files_total: 0 } }, "noFiles"],
    ["no indexed symbols", { downstream: [] }, "noSymbols"],
  ])("says so for %s", async (_name, overrides, key) => {
    stubMap(overrides);

    renderWithProviders(createCard());

    expect(await screen.findByText(getBlastMessage(key))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: getBlastMessage("view.graph") })).not.toBeInTheDocument();
  });

  it("states that there are no callers only for a complete map, and always names the commit", async () => {
    stubMap({ downstream: [], changed_symbols: SYMBOLS, coverage: COMPLETE });

    renderWithProviders(createCard());

    expect(await screen.findByText("1 changed symbol, no downstream callers found.")).toBeInTheDocument();
    expect(await findCommitLine()).toBeInTheDocument();
    expect(screen.getByText("0 callers")).toBeInTheDocument();
    expect(getUncalledHeader(1)).toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    // A complete map can be old, so it can still be rebuilt.
    expect(screen.getAllByRole("button", { name: getBlastMessage("rebuild.button") })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: getBlastMessage("view.graph") })).not.toBeInTheDocument();
  });

  it.each(INCOMPLETE)("warns about %s and states no zero as a fact", async (_name, overrides, title, line) => {
    stubMap({ downstream: [], changed_symbols: SYMBOLS, coverage: COMPLETE, ...overrides });

    renderWithProviders(createCard());

    const alert = await screen.findByRole("note");
    expect(within(alert).getByText(title)).toBeInTheDocument();
    expect(within(alert).getByText(line)).toBeInTheDocument();
    expect(screen.getByText("1 changed symbol, no callers found in the index. Some may be missing.")).toBeInTheDocument();
    expect(screen.getByText("1 symbol")).toBeInTheDocument();
    expect(screen.queryByText("0 callers")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: getBlastMessage("rebuild.button") })).toHaveLength(1);

    // The names still show, and the block says that they may have callers.
    const header = getUncalledHeader(1);
    expect(header).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(header);
    expect(screen.getByText("src/sum.ts").closest("li")).toHaveTextContent("sum");
    expect(screen.getByText("Some callers may be missing.")).toBeInTheDocument();
  });

  it("names the commit with a tooltip, then an icon-only rebuild button, then Graph", async () => {
    stubMap();

    renderWithProviders(createCard());

    const commit = await findCommitLine();
    expect(commit.closest("[title]")).toHaveAttribute("title", "This map shows the code at commit abc1234");
    expect(screen.getByText("abc1234")).toHaveAttribute("aria-hidden", "true");
    const rebuild = screen.getByRole("button", { name: "Rebuild index" });
    expect(rebuild).toHaveAttribute("title", "Rebuild the index from the latest code to update this map");
    expect(rebuild).toHaveTextContent("");
    const graph = screen.getByRole("button", { name: getBlastMessage("view.graph") });
    expect(commit.compareDocumentPosition(rebuild) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rebuild.compareDocumentPosition(graph) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(graph.parentElement!.lastElementChild).toBe(graph);
  });

  it.each(INCOMPLETE)("says in the open block that callers may be missing, with %s", async (_name, overrides) => {
    stubMap({
      changed_symbols: [...SYMBOLS, { name: "unused", file: "src/sum.ts", kind: "function" }],
      downstream: [createImpact("sum", [createCaller("src/service.ts")])],
      coverage: COMPLETE,
      ...overrides,
    });

    renderWithProviders(createCard());
    await screen.findByRole("note");
    const header = getUncalledHeader(1);

    expect(screen.queryByText("Some callers may be missing.")).not.toBeInTheDocument();
    fireEvent.click(header);

    expect(screen.getByText("Some callers may be missing.")).toBeInTheDocument();
  });

  it("says that symbols may be missing when an incomplete map has none", async () => {
    stubMap({ downstream: [], degraded: true, reason: "no_data" });

    renderWithProviders(createCard());

    expect(await screen.findByText(getBlastMessage("noSymbolsIncomplete"))).toBeInTheDocument();
    expect(screen.queryByText(getBlastMessage("noSymbols"))).not.toBeInTheDocument();
  });

  it.each(["flag_off", "index_failed", "index_partial", "repo_too_large", "no_data"] as const)(
    "names the reason `%s`, with a rebuild button unless indexing is off",
    async (reason) => {
      stubMap({ degraded: true, reason });

      renderWithProviders(createCard());

      const alert = await screen.findByRole("note");
      expect(within(alert).getByText(getBlastMessage(`reason.${reason}`))).toBeInTheDocument();
      expect(screen.queryAllByRole("button", { name: getBlastMessage("rebuild.button") })).toHaveLength(
        reason === "flag_off" ? 0 : 1,
      );
    },
  );

  it("puts the rebuild button in the alert only when a rebuild can help", async () => {
    stubMap({ coverage: { ...COMPLETE, files_not_indexed: 2 } });
    renderWithProviders(createCard());
    const helped = await screen.findByRole("note");

    expect(within(helped).getByText("2 changed code files aren't in the index.")).toBeInTheDocument();
    const alertButton = within(helped).getByRole("button", { name: getBlastMessage("rebuild.button") });
    expect(alertButton).not.toHaveAttribute("title");
    expect(screen.getAllByRole("button", { name: getBlastMessage("rebuild.button") })).toHaveLength(1);

    cleanup();
    stubMap({ coverage: { ...COMPLETE, files_total: 5 } });
    renderWithProviders(createCard());
    const unhelped = await screen.findByRole("note");

    expect(within(unhelped).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: getBlastMessage("rebuild.button") })).toBeInTheDocument();
  });
});

const ROUTE_CALLER = createCaller("src/service.ts", { line: 12, endpoints: ["GET /sums"], crons: ["0 3 * * *"] });

describe("BlastRadiusCard — the list", () => {
  it("shows the totals, then per symbol its callers, endpoints and cron jobs", async () => {
    stubMap({
      downstream: [
        createImpact("sum", [ROUTE_CALLER, createCaller("test/sum.test.ts", { line: 5, is_test: true })]),
      ],
    });

    renderWithProviders(createCard());

    const link = await screen.findByRole("link", { name: "src/service.ts:12" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/app/blob/abc1234def5678/src/service.ts#L12");
    expect(link).toHaveAttribute("target", "_blank");
    for (const total of ["1 symbol", "1 endpoint", "1 cron job"]) {
      expect(screen.getByText(total)).toBeInTheDocument();
    }
    const testCaller = screen.getByRole("link", { name: "test/sum.test.ts:5" }).closest("li")!;
    expect(within(testCaller).getByText("test")).toBeInTheDocument();
    expect(within(link.closest("li")!).queryByText("test")).not.toBeInTheDocument();
    const endpoint = screen.getByText("GET /sums");
    const cron = screen.getByText("0 3 * * *");
    expect(link.compareDocumentPosition(endpoint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(endpoint.compareDocumentPosition(cron) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows plain text when the indexed commit is unknown", async () => {
    stubMap({ indexed_sha: null, downstream: [createImpact("sum", [ROUTE_CALLER])] });

    renderWithProviders(createCard());

    expect(await screen.findByText("src/service.ts:12")).toBeInTheDocument();
    expect(screen.getByText(getBlastMessage("unknownCommit"))).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("starts every symbol open with at most 20 callers, and closes and opens them", async () => {
    stubMap({
      downstream: [
        createImpact("sum", [createCaller("src/one.ts")]),
        createImpact("title", [createCaller("src/two.ts")]),
      ],
    });
    renderWithProviders(createCard());
    await findCommitLine();

    expect(getRow("sum")).toHaveAttribute("aria-expanded", "true");
    expect(getRow("title")).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(getRow("title"));

    expect(getRow("title")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("src/two.ts:3")).not.toBeInTheDocument();
    fireEvent.click(getRow("title"));
    expect(screen.getByText("src/two.ts:3")).toBeInTheDocument();
  });

  it("starts only the first symbol open with more, and says how many callers are hidden", async () => {
    const many = Array.from({ length: 20 }, (_, index) => createCaller(`src/use-${index}.ts`));
    stubMap({
      downstream: [
        createImpact("sum", many, { caller_count: 25 }),
        createImpact("title", [createCaller("src/two.ts")]),
      ],
    });

    renderWithProviders(createCard());

    await findCommitLine();
    expect(getRow("sum")).toHaveAttribute("aria-expanded", "true");
    expect(getRow("title")).toHaveAttribute("aria-expanded", "false");
    expect(getRow("sum")).toHaveTextContent("20 of 25 callers");
    expect(screen.getByText(getBlastMessage("moreCallers.note"))).toBeInTheDocument();
    expect(getRow("title")).toHaveTextContent("1 caller");
  });

  it("keeps the symbols without callers in a closed block that lists their name, file and kind", async () => {
    stubMap({
      changed_symbols: [
        ...SYMBOLS,
        { name: "unused", file: "src/sum.ts", kind: "function" },
        { name: "spare", file: "src/other.ts", kind: "" },
      ],
      downstream: [createImpact("sum", [createCaller("src/service.ts")])],
    });
    renderWithProviders(createCard());
    await findCommitLine();
    const header = getUncalledHeader(2);

    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("unused")).not.toBeInTheDocument();
    fireEvent.click(header);

    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("unused").closest("li")!.textContent).toBe("unusedsrc/sum.tsfunction");
    expect(screen.getByText("spare").closest("li")!.textContent).toBe("sparesrc/other.ts");
    expect(screen.queryByText("Some callers may be missing.")).not.toBeInTheDocument();
  });

  it("opens the graph from the Graph button and returns the focus to it", async () => {
    stubMap();
    renderWithProviders(createCard());
    const button = await screen.findByRole("button", { name: getBlastMessage("view.graph") });

    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: getBlastMessage("graph.title") });
    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });
});

function createNames(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`);
}

describe("BlastRadiusCard — long lists", () => {
  function countItems(name: string): number[] {
    return screen.getAllByRole("list", { name }).map((list) => within(list).getAllByRole("listitem").length);
  }

  it("shows 10 endpoints and cron jobs until asked, each list on its own", async () => {
    const endpoints = createNames("GET /e", 12);
    const crons = createNames("cron ", 11);
    const downstream = [
      createImpact("sum", [createCaller("src/one.ts", { endpoints, crons })]),
      createImpact("title", [createCaller("src/two.ts", { endpoints })]),
    ];
    let map = createBlast({ downstream });
    stubApi(() => respondJson(map));
    const card = renderWithClient();
    await findCommitLine();

    expect(countItems("12 endpoints")).toEqual([10, 10]);
    expect(countItems("11 cron jobs")).toEqual([10]);
    const [first, second] = screen.getAllByRole("button", { name: "2 more" });
    expect(first).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(first!);

    expect(first).toHaveTextContent("Show fewer");
    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(countItems("12 endpoints")).toEqual([12, 10]);
    expect(countItems("11 cron jobs")).toEqual([10]);
    expect(second).toHaveAttribute("aria-expanded", "false");

    // A reload keeps the list open.
    map = createBlast({ downstream, indexed_sha: "fff0000aaa" });
    await act(() => card.queryClient.invalidateQueries());
    expect(await screen.findByText(getCommitText("fff0000"))).toBeInTheDocument();
    expect(countItems("12 endpoints")).toEqual([12, 10]);

    fireEvent.click(getRow("sum"));
    fireEvent.click(getRow("sum"));

    expect(countItems("12 endpoints")).toEqual([10, 10]);
  });

  it("has no button for 10 endpoints", async () => {
    stubMap({ downstream: [createImpact("sum", [createCaller("src/one.ts", { endpoints: createNames("GET /e", 10) })])] });

    renderWithProviders(createCard());
    await findCommitLine();

    expect(countItems("10 endpoints")).toEqual([10]);
    expect(screen.queryByRole("button", { name: /more$/ })).not.toBeInTheDocument();
  });

  it("counts all endpoints in the totals and in the graph", async () => {
    stubMap({ downstream: [createImpact("sum", [createCaller("src/one.ts", { endpoints: createNames("GET /e", 12) })])] });
    renderWithProviders(createCard());
    await findCommitLine();

    expect(screen.getByText("12 endpoints")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: getBlastMessage("view.graph") }));

    expect(screen.getByRole("heading", { name: "12 endpoints" })).toBeInTheDocument();
  });
});

describe("BlastRadiusCard — rebuilding the index", () => {
  async function startRebuild(overrides: Partial<BlastRadiusResponse>, answerResync?: () => Response) {
    let map = createBlast(overrides);
    const api = stubApi(() => respondJson(map), answerResync);
    const card = renderWithClient();
    const button = await screen.findByRole("button", { name: getBlastMessage("rebuild.button") });
    // Fake from here, so the poll of the index state is advanced by hand.
    vi.useFakeTimers();
    button.focus();
    fireEvent.click(button);
    await act(() => vi.advanceTimersByTimeAsync(10));

    return {
      api,
      card,
      button,
      finish: async (next: BlastRadiusResponse) => {
        map = next;
        api.state.resync = { id: "job-1", state: "done", reason: null };
        await act(() => vi.advanceTimersByTimeAsync(2_100));
      },
      fail: async (reason: ResyncFailureReason, next: BlastRadiusResponse = map) => {
        map = next;
        api.state.resync = { id: "job-1", state: "failed", reason };
        await act(() => vi.advanceTimersByTimeAsync(2_100));
      },
    };
  }

  it("keeps the focused button disabled while it waits, then reloads every loaded map", async () => {
    const rebuild = await startRebuild({ degraded: true, reason: "index_partial" });
    // The button is in the alert, and the title row says that a rebuild runs.
    expect(within(screen.getByRole("note")).getByRole("button")).toBe(rebuild.button);
    expect(screen.getByText("Rebuilding…")).toBeInTheDocument();
    expect(screen.queryByText(getCommitText())).not.toBeInTheDocument();
    const otherKey = getBlastRadiusQueryOptions("pr-9", "head", ["a.ts"]).queryKey;
    rebuild.card.queryClient.setQueryData(otherKey, createBlast());

    expect(rebuild.button).toHaveAttribute("aria-disabled", "true");
    expect(rebuild.button).toHaveFocus();
    expect(screen.getByText(getBlastMessage("rebuild.running"))).toHaveAttribute("role", "status");
    fireEvent.click(rebuild.button);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(rebuild.api.countRequests("/resync")).toBe(1);

    await rebuild.finish(createBlast({ indexed_sha: "fff0000aaa" }));

    expect(screen.getByText(getCommitText("fff0000"))).toBeInTheDocument();
    expect(screen.queryByText("Rebuilding…")).not.toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.queryByText(getBlastMessage("rebuild.running"))).not.toBeInTheDocument();
    expect(rebuild.card.queryClient.getQueryState(otherKey)?.isInvalidated).toBe(true);
  });

  it("reloads the map also when the card that started it is gone", async () => {
    const rebuild = await startRebuild({});
    const key = getBlastRadiusQueryOptions("pr-1", "head", ["src/sum.ts"]).queryKey;
    rebuild.card.show(null);

    await rebuild.finish(createBlast());

    expect(rebuild.card.queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("swaps the commit for `Rebuilding…` also with the button in the title row", async () => {
    const rebuild = await startRebuild({});

    expect(screen.getByText("Rebuilding…")).toBeInTheDocument();
    expect(screen.getByText("Rebuilding the index…")).toHaveAttribute("role", "status");
    expect(screen.queryByText(getCommitText())).not.toBeInTheDocument();
    expect(rebuild.button).toHaveAttribute("aria-disabled", "true");
    expect(rebuild.button).toHaveFocus();

    await rebuild.finish(createBlast());

    expect(screen.getByText(getCommitText())).toBeInTheDocument();
    expect(screen.queryByText("Rebuilding…")).not.toBeInTheDocument();
    expect(rebuild.button).toHaveAttribute("aria-disabled", "false");
  });

  it("says below the numbers that the rebuild couldn't be started, and reloads nothing", async () => {
    const rebuild = await startRebuild({}, () => respondJson({ status: "failed", degraded: true }));

    const failure = screen.getByRole("alert");
    expect(failure).toHaveTextContent("The rebuild couldn't be started.");
    expect(rebuild.api.countRequests("/blast")).toBe(1);
    expect(screen.getByText("1 symbol").compareDocumentPosition(failure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(getCommitText())).toBeInTheDocument();
    expect(screen.queryByText("Rebuilding…")).not.toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: getBlastMessage("rebuild.button") })).toHaveAttribute(
      "aria-disabled",
      "false",
    );
  });

  it("reloads the map once after 3 minutes and says that the rebuild may still run", async () => {
    const rebuild = await startRebuild({});

    await act(() => vi.advanceTimersByTimeAsync(3 * 60_000 - 4_000));
    expect(rebuild.api.countRequests("/blast")).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(8_000));

    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("The rebuild is taking longer than 3 minutes.")).toBeInTheDocument();
    expect(within(alert).getByText("It may still be running, so reload the page later.")).toBeInTheDocument();
    expect(rebuild.api.countRequests("/blast")).toBe(2);
    expect(screen.getByText(getCommitText())).toBeInTheDocument();
  });

  const INCOMPLETE_MAP = { degraded: true, reason: "index_partial" as const };

  it.each<[string, Partial<BlastRadiusResponse>, Partial<BlastRadiusResponse>]>([
    ["from the alert to the title row", INCOMPLETE_MAP, {}],
    ["from the title row to the alert", {}, INCOMPLETE_MAP],
  ])("moves the focus with the button %s", async (_name, before, after) => {
    const rebuild = await startRebuild(before);

    await rebuild.finish(createBlast(after));

    const button = screen.getByRole("button", { name: getBlastMessage("rebuild.button") });
    expect(button).not.toBe(rebuild.button);
    expect(button).toHaveFocus();
  });

  it.each<[string, () => HTMLElement]>([
    [
      "another element",
      () => {
        const row = getRow("sum");
        row.focus();

        return row;
      },
    ],
    [
      "the page",
      () => {
        (document.activeElement as HTMLElement).blur();

        return document.body;
      },
    ],
  ])("leaves the focus on %s when the button moves", async (_name, moveFocus) => {
    const rebuild = await startRebuild(INCOMPLETE_MAP);
    const focused = moveFocus();

    await rebuild.finish(createBlast());

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(focused);
  });

  /** The texts of the specification, split into the alert's title and its line. */
  const FAILURES: [ResyncFailureReason, string, string | null][] = [
    [
      "download_failed",
      "The rebuild failed: the code couldn't be downloaded.",
      "Check your connection and the GitHub token in Settings.",
    ],
    [
      "not_cloned",
      "The rebuild failed: the repository isn't cloned yet.",
      "If you just added it, wait a moment. Otherwise, use the refresh button on the pull request list to clone it.",
    ],
    ["index_build_failed", "The rebuild failed: the index couldn't be built.", null],
  ];

  it.each(FAILURES)(
    "shows the text of `%s` in one alert, between the warning and the list",
    async (reason, title, line) => {
      const rebuild = await startRebuild(INCOMPLETE_MAP);

      await rebuild.fail(reason);

      const alert = screen.getByRole("alert");
      expect(within(alert).getByText(title)).toBeInTheDocument();
      if (line) {
        expect(within(alert).getByText(line)).toBeInTheDocument();
      }
      expect(alert.textContent).toBe(`${title}${line ?? ""}`);
      expect(screen.getByRole("note").compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(alert.compareDocumentPosition(getRow("sum")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByText(getCommitText())).toBeInTheDocument();
    },
  );

  it("reloads every loaded map after a failed index build, and only then shows the alert", async () => {
    let answerMap: () => Response | Promise<Response> = () => {
      return respondJson(createBlast());
    };
    const api = stubApi(() => {
      return answerMap();
    });
    const card = renderWithClient();
    const button = await screen.findByRole("button", { name: getBlastMessage("rebuild.button") });
    const otherKey = getBlastRadiusQueryOptions("pr-9", "head", ["a.ts"]).queryKey;
    card.queryClient.setQueryData(otherKey, createBlast());
    vi.useFakeTimers();
    fireEvent.click(button);
    await act(() => vi.advanceTimersByTimeAsync(10));
    let release: (response: Response) => void = () => {};
    answerMap = () => {
      return new Promise<Response>((resolve) => {
        return release = resolve;
      });
    };

    api.state.resync = { id: "job-1", state: "failed", reason: "index_build_failed" };
    await act(() => vi.advanceTimersByTimeAsync(2_100));

    expect(api.countRequests("/blast")).toBe(2);
    expect(card.queryClient.getQueryState(otherKey)?.isInvalidated).toBe(true);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => release(respondJson(createBlast({ indexed_sha: "fff0000aaa" }))));
    await act(() => vi.advanceTimersByTimeAsync(10));

    expect(screen.getByRole("alert")).toHaveTextContent("The rebuild failed: the index couldn't be built.");
    expect(screen.getByText(getCommitText("fff0000"))).toBeInTheDocument();
  });

  it.each(["download_failed", "not_cloned"] as const)("reloads no map after `%s`", async (reason) => {
    const rebuild = await startRebuild({});
    const key = getBlastRadiusQueryOptions("pr-1", "head", ["src/sum.ts"]).queryKey;

    await rebuild.fail(reason);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(rebuild.api.countRequests("/blast")).toBe(1);
    expect(rebuild.card.queryClient.getQueryState(key)?.isInvalidated).toBe(false);
  });

  it("shows the warning, the unknown commit, the button and the alert for a damaged index", async () => {
    const rebuild = await startRebuild({});

    await rebuild.fail(
      "index_build_failed",
      createBlast({ degraded: true, reason: "index_failed", indexed_sha: null, downstream: [] }),
    );

    const warning = screen.getByRole("note");
    expect(within(warning).getByText("Indexing the repository failed.")).toBeInTheDocument();
    expect(within(warning).getByRole("button", { name: getBlastMessage("rebuild.button") })).toBeInTheDocument();
    expect(screen.getByText("Indexed commit unknown")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The rebuild failed: the index couldn't be built.");
  });

  it("shows only the warning, no alert, when the rebuilt index is incomplete", async () => {
    const rebuild = await startRebuild({});

    await rebuild.finish(createBlast(INCOMPLETE_MAP));

    expect(screen.getByRole("note")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("removes the alert when the user starts another rebuild", async () => {
    const rebuild = await startRebuild({});
    await rebuild.fail("download_failed");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    rebuild.api.state.resync = { id: "job-1", state: "running", reason: null };

    fireEvent.click(screen.getByRole("button", { name: getBlastMessage("rebuild.button") }));
    await act(() => vi.advanceTimersByTimeAsync(10));

    expect(screen.getByText("Rebuilding…")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("BlastRadiusCard — toasts around a rebuild", () => {
  const ALERT_TITLES = {
    download_failed: "The rebuild failed: the code couldn't be downloaded.",
    not_cloned: "The rebuild failed: the repository isn't cloned yet.",
    index_build_failed: "The rebuild failed: the index couldn't be built.",
    notStarted: "The rebuild couldn't be started.",
    timeout: "The rebuild is taking longer than 3 minutes.",
  };
  const DATABASE_ERROR = "The database is down";

  function failWithServerError(): Response {
    return respondJson({ error: { message: DATABASE_ERROR } }, 500);
  }

  function failNetwork(): Promise<Response> {
    return Promise.reject(new TypeError("Failed to fetch"));
  }

  /** The loaded card with the app's own query client, which decides what gets a toast. */
  async function loadWithToasts(answerResync?: () => Response | Promise<Response>) {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    let answerMap: () => Response | Promise<Response> = () => respondJson(createBlast());
    const api = stubApi(() => answerMap(), answerResync);
    const card = renderWithClient(createQueryClient());
    const button = await screen.findByRole("button", { name: getBlastMessage("rebuild.button") });
    vi.useFakeTimers();

    /** Long enough for the poll, a reload and its one retry. */
    const advance = async (ms = 5_000) => {
      await act(() => vi.advanceTimersByTimeAsync(ms));
      await act(() => vi.advanceTimersByTimeAsync(10));
    };

    return {
      api,
      toast,
      advance,
      answerMapWith: (next: () => Response | Promise<Response>) => {
        answerMap = next;
      },
      startRebuild: async () => {
        fireEvent.click(button);
        await act(() => vi.advanceTimersByTimeAsync(10));
      },
      endRebuild: (state: "done" | "failed", reason: ResyncFailureReason | null = null) => {
        api.state.resync = { id: "job-1", state, reason };
      },
      /** A later load of the same map, not started by a rebuild. */
      reloadMap: async () => {
        await act(async () => {
          void card.queryClient.invalidateQueries();
        });
        await advance();
      },
    };
  }

  it.each<[string, () => Response | Promise<Response>, string]>([
    ["the server can't be reached", failNetwork, "Cannot reach the DevDigest engine"],
    ["the server answers with an error", failWithServerError, DATABASE_ERROR],
  ])(
    "shows a toast when the map can't be reloaded after a failed index build, because %s",
    async (_name, answer, message) => {
      const page = await loadWithToasts();
      await page.startRebuild();
      page.answerMapWith(answer);

      page.endRebuild("failed", "index_build_failed");
      await page.advance();

      expect(page.toast).toHaveBeenCalledTimes(1);
      expect(page.toast).toHaveBeenCalledWith(expect.stringContaining(message));
      expect(screen.getByRole("alert")).toHaveTextContent(ALERT_TITLES.index_build_failed);
      expect(screen.getByText(getCommitText())).toBeInTheDocument();
      expect(getRow("sum")).toBeInTheDocument();
    },
  );

  it.each(["download_failed", "not_cloned", "index_build_failed"] as const)(
    "shows the alert and no toast for `%s`",
    async (reason) => {
      const page = await loadWithToasts();
      await page.startRebuild();

      page.endRebuild("failed", reason);
      await page.advance();

      expect(screen.getByRole("alert")).toHaveTextContent(ALERT_TITLES[reason]);
      expect(page.toast).not.toHaveBeenCalled();

      // The toast can happen on this page: a later load of the map that fails shows one.
      page.answerMapWith(failWithServerError);
      await page.reloadMap();
      expect(page.toast).toHaveBeenCalledWith(DATABASE_ERROR);
    },
  );

  it.each<[string, () => Response | Promise<Response>]>([
    ["the server can't be reached", failNetwork],
    ["the server answers with an error", failWithServerError],
    ["the answer has no ID", () => respondJson({ status: "accepted" })],
  ])("shows the alert and no toast when the rebuild can't be started because %s", async (_name, answerResync) => {
    const page = await loadWithToasts(answerResync);

    await page.startRebuild();
    await page.advance();

    expect(screen.getByRole("alert")).toHaveTextContent(ALERT_TITLES.notStarted);
    expect(page.toast).not.toHaveBeenCalled();

    page.answerMapWith(failWithServerError);
    await page.reloadMap();
    expect(page.toast).toHaveBeenCalledWith(DATABASE_ERROR);
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["the server can't be reached", failNetwork],
    ["the server answers with an error", failWithServerError],
  ])(
    "adds no toast when the reload after 3 minutes fails because %s, but a later load of the map does",
    async (_name, answer) => {
      const page = await loadWithToasts();
      await page.startRebuild();
      page.answerMapWith(answer);

      await page.advance(3 * 60_000);
      await page.advance();

      // The first load, the reload and its retry.
      expect(page.api.countRequests("/blast")).toBe(3);
      expect(screen.getByRole("alert")).toHaveTextContent(ALERT_TITLES.timeout);
      expect(getRow("sum")).toBeInTheDocument();
      expect(page.toast).not.toHaveBeenCalled();

      await page.reloadMap();

      expect(page.api.countRequests("/blast")).toBe(5);
      expect(page.toast).toHaveBeenCalledTimes(1);
    },
  );

  it("shows a toast when the map can't be reloaded after a successful rebuild", async () => {
    const page = await loadWithToasts();
    await page.startRebuild();
    page.answerMapWith(failWithServerError);

    page.endRebuild("done");
    await page.advance();

    expect(page.toast).toHaveBeenCalledTimes(1);
    expect(page.toast).toHaveBeenCalledWith(DATABASE_ERROR);
    expect(screen.queryByText(ALERT_TITLES.index_build_failed)).not.toBeInTheDocument();
  });
});
