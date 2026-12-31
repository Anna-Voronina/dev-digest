import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { PrBriefRecord, PrBriefState, PrDetail, ReviewRecord, Risk } from "@devdigest/shared";
import { useBriefGeneration } from "@/domains/brief/mutations";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { createBlast, createHistory } from "@/test/blast";
import { useRebuildIndex } from "../BlastRadiusCard/useRebuildIndex";
import { PrOverview } from "./PrOverview";

const PR: PrDetail = {
  number: 482,
  title: "Add rate limiting",
  author: "dev",
  branch: "feat/x",
  base: "main",
  head_sha: "abc1234",
  additions: 1,
  deletions: 0,
  files_count: 2,
  status: "open",
  body: "The description of the PR",
  files: [
    { path: "src/alerts/IndexAlerts.tsx", additions: 1, deletions: 0 },
    { path: "package.json", additions: 1, deletions: 0 },
  ],
  commits: [],
  linked_issue: null,
};

const RISKS: Risk[] = [
  {
    kind: "security",
    title: "The limit can be skipped",
    explanation: "Check the header that names the client.",
    severity: "high",
    file_refs: ["src/alerts/IndexAlerts.tsx", "src/map/caller.ts"],
  },
  { kind: "deps", title: "A new dependency", explanation: "Check its licence.", severity: "medium", file_refs: ["package.json"] },
  { kind: "other", title: "A small thing", explanation: "Nothing much.", severity: "low", file_refs: ["src/gone.ts"] },
];

function createBrief(overrides: Partial<PrBriefRecord> = {}): PrBriefRecord {
  return {
    summary: "Limits the public API.",
    risks: RISKS,
    review_focus: [
      { file: "src/alerts/IndexAlerts.tsx", line: 12, reason: "Check the limit." },
      { file: "src/map/caller.ts", line: 8, reason: "Check the caller." },
      { file: "package.json", line: 3, reason: "Check the version." },
    ],
    risks_named: 3,
    review_focus_named: 3,
    gaps: [],
    map_files: ["src/map/caller.ts"],
    head_sha: "head5678",
    indexed_sha: "index999",
    provider: "openrouter",
    model: "deepseek/deepseek-v4-flash",
    tokens_in: 8234,
    tokens_out: 1290,
    cost_usd: 0.014,
    generated_at: "2000-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function createState(brief: PrBriefRecord | null, overrides: Partial<PrBriefState> = {}): PrBriefState {
  return { brief, is_outdated: false, is_generating: false, ...overrides };
}

function createReview(overrides: Partial<ReviewRecord> = {}): ReviewRecord {
  const finding = {
    review_id: "r",
    category: "bug" as const,
    title: "t",
    file: "package.json",
    start_line: 1,
    end_line: 1,
    rationale: "why",
    confidence: 0.9,
    accepted_at: null,
    dismissed_at: null,
  };

  return {
    id: "review-new",
    pr_id: "pr-1",
    agent_id: "a1",
    agent_name: "Newest Agent",
    run_id: "run-1",
    kind: "review",
    verdict: "request_changes",
    summary: "THE REVIEW'S OWN SUMMARY",
    score: 42,
    model: null,
    created_at: "2026-01-02T00:00:00Z",
    is_latest_round: true,
    findings: [
      { ...finding, id: "f1", severity: "CRITICAL" },
      { ...finding, id: "f2", severity: "WARNING" },
    ],
    ...overrides,
  };
}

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

interface IServer {
  brief: PrBriefState;
  briefStatus: number;
  reviews: ReviewRecord[];
  reviewsStatus: number;
  intent: unknown;
  /** While set, the brief's GET waits for it. */
  briefDelay: Promise<void> | null;
  briefReads: number;
  posts: number;
}

/** A fake API; a test changes it between requests. A generation never answers. */
function stubApi(overrides: Partial<IServer> = {}): IServer {
  const server: IServer = {
    brief: createState(null),
    briefStatus: 200,
    reviews: [],
    reviewsStatus: 200,
    intent: INTENT,
    briefDelay: null,
    briefReads: 0,
    posts: 0,
    ...overrides,
  };
  const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;

    if (path === "/pulls/pr-1/brief") {
      if (init?.method === "POST") {
        server.posts += 1;

        return new Promise<Response>(() => {});
      }

      server.briefReads += 1;
      await server.briefDelay;

      return respond(server.brief, server.briefStatus);
    }

    const answers: Record<string, [unknown, number]> = {
      "/pulls/pr-1/intent": [{ intent: server.intent, is_outdated: false, is_generating: false }, 200],
      "/pulls/pr-1/reviews": [server.reviews, server.reviewsStatus],
      "/pulls/pr-1/blast": [createBlast(), 200],
      "/pulls/pr-1/history": [createHistory(), 200],
    };
    const [body, status] = answers[path] ?? [[], 200];

    return respond(body, status);
  });

  return server;
}

function Harness({ onOpenFile }: { onOpenFile: (path: string, line: number | null) => void }) {
  const generation = useBriefGeneration("pr-1");
  const rebuildIndex = useRebuildIndex("r1");

  return (
    <PrOverview
      prId="pr-1"
      pr={PR}
      repoFullName="acme/api"
      rebuildIndex={rebuildIndex}
      generation={generation}
      onOpenFile={onOpenFile}
    />
  );
}

let queryClient: QueryClient;

function renderOverview() {
  const onOpenFile = vi.fn();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
        <Harness onOpenFile={onOpenFile} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );

  return { onOpenFile };
}

async function reloadBrief() {
  await act(async () => {
    await queryClient.invalidateQueries({ queryKey: ["pr-brief"] });
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const getBriefCard = () => within(screen.getByRole("region", { name: "PR Brief" }));
const getRisks = () => within(screen.getByRole("region", { name: "Risk areas" }));
const getFocus = () => within(screen.getByRole("region", { name: "Review focus — read these first" }));
const queryRisks = () => screen.queryByRole("region", { name: "Risk areas" });
const queryFocus = () => screen.queryByRole("region", { name: "Review focus — read these first" });
const findSummary = () => screen.findByText("Limits the public API.");
const getToggle = (title: string) => getRisks().getByRole("button", { name: new RegExp(title) });
const getRiskItem = (title: string) => within(getToggle(title).closest("li")!);
const getFocusItem = (index: number) => getFocus().getAllByRole("listitem")[index]!;

function isBefore(first: Node, second: Node): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe("PrOverview — layout (AC-1)", () => {
  it("shows the blocks in order, with Intent beside Risk areas", async () => {
    stubApi({ brief: createState(createBrief()) });
    renderOverview();
    await findSummary();
    await screen.findByText(INTENT.summary);

    const blocks = [
      screen.getByRole("region", { name: "PR Brief" }),
      screen.getByRole("region", { name: "Review focus — read these first" }),
      screen.getByRole("region", { name: "Intent" }),
      screen.getByRole("region", { name: "Risk areas" }),
      await screen.findByRole("region", { name: "Blast Radius" }),
      screen.getByText(PR.body!),
    ];

    blocks.slice(1).forEach((block, index) => {
      expect(isBefore(blocks[index]!, block)).toBe(true);
    });
    const intentCell = blocks[2]!.parentElement!;
    expect(intentCell.parentElement).toBe(blocks[3]!.parentElement!.parentElement);
    expect(intentCell).not.toHaveClass("xl:col-span-2");
  });

  it("gives Intent the full width without a Risk areas card, and keeps it mounted when that appears", async () => {
    stubApi();
    renderOverview();
    await screen.findByText("No brief yet");
    const intent = await screen.findByRole("region", { name: "Intent" });

    expect(intent.parentElement).toHaveClass("xl:col-span-2");
    expect(queryRisks()).not.toBeInTheDocument();
    expect(queryFocus()).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Generate brief" }));

    expect(await screen.findByRole("region", { name: "Risk areas" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Intent" })).toBe(intent);
    expect(intent.parentElement).not.toHaveClass("xl:col-span-2");
  });
});

describe("PrOverview — the PR Brief card", () => {
  it("offers to generate the first brief, without a hint when there is an intent (AC-3, AC-4)", async () => {
    const server = stubApi({ reviews: [createReview()] });
    renderOverview();

    expect(await screen.findByText("No brief yet")).toBeInTheDocument();
    await screen.findByText(INTENT.summary);
    expect(getBriefCard().getByText("Generate a Why+Risk brief for this PR.")).toBeInTheDocument();
    expect(screen.queryByText("Generate the intent first for a better brief.")).not.toBeInTheDocument();
    expect(getBriefCard().queryByText("Request changes")).not.toBeInTheDocument();
    expect(queryRisks()).not.toBeInTheDocument();
    expect(queryFocus()).not.toBeInTheDocument();
    expect(server.posts).toBe(0);
  });

  it("says below the button that an intent would help, and the button still works (AC-4)", async () => {
    const server = stubApi({ intent: null });
    renderOverview();
    const hint = await screen.findByText("Generate the intent first for a better brief.");
    const button = getBriefCard().getByRole("button", { name: "Generate brief" });

    expect(isBefore(button, hint)).toBe(true);
    fireEvent.click(button);

    await waitFor(() => {
      expect(server.posts).toBe(1);
    });
  });

  it("shows the newest review's verdict above the summary, and the brief's cost under the score (AC-5, AC-6, AC-8)", async () => {
    stubApi({
      brief: createState(createBrief()),
      reviews: [
        createReview({ id: "summary", kind: "summary", agent_name: "Summary Agent" }),
        createReview(),
        createReview({ id: "old", agent_name: "Older Agent", verdict: "approve", score: 99 }),
      ],
    });
    renderOverview();
    const verdict = await getBriefCard().findByText("Request changes");
    const card = getBriefCard();

    expect(card.getByRole("button", { name: "Refresh brief" })).toBeEnabled();
    expect(card.getByText("2 findings · 1 blocker")).toBeInTheDocument();
    expect(card.getByText("Newest Agent")).toBeInTheDocument();
    expect(card.queryByText("Older Agent")).not.toBeInTheDocument();
    expect(card.queryByText("THE REVIEW'S OWN SUMMARY")).not.toBeInTheDocument();
    expect(isBefore(verdict, card.getByText("Limits the public API."))).toBe(true);
    expect(isBefore(card.getByText("42"), card.getByText("BRIEF COST"))).toBe(true);
    expect(card.getByText("$0.014")).toBeInTheDocument();
    expect(card.getByText("8.2K→1.3K")).toBeInTheDocument();
    expect(card.queryByText("RUN COST")).not.toBeInTheDocument();
  });

  it.each([
    { name: "the PR has no review", reviews: [], reviewsStatus: 200 },
    { name: "the reviews can't be loaded", reviews: [createReview()], reviewsStatus: 500 },
  ])("shows the summary and the cost without a verdict when $name (AC-7, AC-8)", async ({ reviews, reviewsStatus }) => {
    stubApi({ brief: createState(createBrief()), reviews, reviewsStatus });
    renderOverview();
    await findSummary();

    expect(getBriefCard().getByText("BRIEF COST")).toBeInTheDocument();
    expect(getBriefCard().queryByText("Request changes")).not.toBeInTheDocument();
    expect(getBriefCard().queryByText(/finding/)).not.toBeInTheDocument();
    expect(getBriefCard().queryByText("PR SCORE")).not.toBeInTheDocument();
  });

  it("shows one dash for an unknown cost and leaves unknown tokens out (AC-8)", async () => {
    stubApi({ brief: createState(createBrief({ cost_usd: null, tokens_in: null, tokens_out: null })) });
    renderOverview();
    await findSummary();

    const label = getBriefCard().getByText("BRIEF COST");

    expect(label.parentElement).toHaveTextContent(/^BRIEF COST—$/);
    expect(label.parentElement!.querySelector("svg")).toBeNull();
  });

  it("names the missing inputs in a closed row, and lists them with their reasons when opened (AC-9)", async () => {
    const gap = { label: null, included: null, total: null };
    const server = stubApi({
      brief: createState(
        createBrief({
          gaps: [
            { ...gap, input: "intent", reason: "missing" },
            { ...gap, input: "blast", reason: "incomplete" },
            { ...gap, input: "files", reason: "shortened", included: 80, total: 240 },
            { ...gap, input: "document", reason: "shortened", label: "docs/api.md" },
            { ...gap, input: "document", reason: "too_large", label: "docs/big.md" },
          ],
        }),
      ),
    });
    renderOverview();
    await findSummary();
    const row = getBriefCard().getByRole("button", {
      name: "Missing or incomplete: intent, Blast Radius map, files, 2 documents",
    });

    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(getBriefCard().queryByText("When this brief was generated:")).not.toBeInTheDocument();

    fireEvent.click(row);

    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(getBriefCard().getByText("When this brief was generated:")).toBeInTheDocument();
    const inputs = within(getBriefCard().getByRole("list", { name: "Inputs" })).getAllByRole("listitem");
    const documents = within(getBriefCard().getByRole("list", { name: "Documents" })).getAllByRole("listitem");
    expect(inputs.map((item) => item.textContent)).toEqual([
      "Intentnot generated yet",
      "Blast Radius mapincomplete",
      "Changed files80 of 240 files",
    ]);
    expect(documents.map((item) => item.textContent)).toEqual(["docs/api.mdshortened", "docs/big.mdtoo large"]);

    // The same brief keeps the row open, a new one starts closed.
    await reloadBrief();
    expect(row).toHaveAttribute("aria-expanded", "true");
    server.brief = createState({ ...server.brief.brief!, generated_at: "2000-01-02T00:00:00.000Z" });
    await reloadBrief();

    await waitFor(() => {
      expect(getBriefCard().getByRole("button", { name: /^Missing or incomplete/ })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    });
  });

  it.each([
    { label: "docs/a.md", name: "Missing or incomplete: 1 document" },
    { label: null, name: "Missing or incomplete: documents" },
  ])("counts the documents as '$name' and shows no empty group (AC-9)", async ({ label, name }) => {
    stubApi({
      brief: createState(
        createBrief({ gaps: [{ input: "document", reason: "missing", label, included: null, total: null }] }),
      ),
    });
    renderOverview();
    await findSummary();

    fireEvent.click(getBriefCard().getByRole("button", { name }));

    expect(getBriefCard().getByRole("list", { name: "Documents" })).toBeInTheDocument();
    expect(getBriefCard().queryByRole("list", { name: "Inputs" })).not.toBeInTheDocument();
  });

  it("shows no row when nothing was missing (AC-9)", async () => {
    stubApi({ brief: createState(createBrief()) });
    renderOverview();
    await findSummary();

    expect(screen.queryByRole("button", { name: /^Missing or incomplete/ })).not.toBeInTheDocument();
  });

  it("shows the outdated note as a warning without a button, and keeps the brief (AC-43)", async () => {
    stubApi({ brief: createState(createBrief(), { is_outdated: true }) });
    renderOverview();
    await findSummary();

    const note = getBriefCard().getByRole("note");

    expect(note).toHaveTextContent("The PR has changed since this brief was generated.");
    expect(within(note).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows a placeholder while loading, then an error with a retry, and the rest of the tab works (AC-10)", async () => {
    let release = () => {};
    const server = stubApi({
      briefStatus: 500,
      briefDelay: new Promise<void>((resolve) => {
        release = resolve;
      }),
    });
    renderOverview();
    await screen.findByText(INTENT.summary);

    expect(screen.queryByText("No brief yet")).not.toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the brief.")).not.toBeInTheDocument();

    release();

    expect(await getBriefCard().findByRole("alert")).toHaveTextContent("Couldn't load the brief.");
    expect(screen.getByText(PR.body!)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Blast Radius" })).toBeInTheDocument();

    server.briefStatus = 200;
    server.brief = createState(createBrief());
    fireEvent.click(getBriefCard().getByRole("button", { name: "Try again" }));

    expect(await findSummary()).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the brief.")).not.toBeInTheDocument();
  });

  it("shows every text of the model as plain text (AC-11)", async () => {
    const hostile = '[link](https://evil.example) ![image](https://evil.example/x.png) <img src="x"> <a href="y">a</a>';
    stubApi({
      brief: createState(
        createBrief({
          summary: hostile,
          risks: [{ ...RISKS[1]!, title: `T ${hostile}`, explanation: `E ${hostile}` }],
          review_focus: [{ file: "package.json", line: 1, reason: `R ${hostile}` }],
        }),
      ),
    });
    renderOverview();
    await screen.findByText(hostile);
    fireEvent.click(getToggle("T "));

    for (const text of [`T ${hostile}`, `E ${hostile}`, `R ${hostile}`]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    for (const region of [getBriefCard(), getRisks(), getFocus()]) {
      expect(region.queryByRole("link")).not.toBeInTheDocument();
      expect(region.queryByRole("img", { name: /./ })).not.toBeInTheDocument();
    }
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("PrOverview — Risk areas (AC-12, AC-13, AC-15, AC-17)", () => {
  it("shows closed rows with kind, title, severity, the first file's name and how many more there are", async () => {
    stubApi({ brief: createState(createBrief()) });
    renderOverview();
    await findSummary();

    expect(getToggle("The limit can be skipped")).toHaveAccessibleName(/Security: .*High/);
    expect(getToggle("A new dependency")).toHaveAccessibleName(/Dependencies: .*Medium/);
    expect(getToggle("A small thing")).toHaveAccessibleName(/Other risk: .*Low/);
    expect(getRisks().queryByText(RISKS[0]!.explanation)).not.toBeInTheDocument();

    const first = getRiskItem("The limit can be skipped");
    const file = first.getByRole("button", { name: "src/alerts/IndexAlerts.tsx" });
    expect(file).toHaveTextContent(/^IndexAlerts\.tsx$/);
    expect(file).toHaveAttribute("title", "src/alerts/IndexAlerts.tsx");
    expect(first.getByText("+1 file")).toBeInTheDocument();
    expect(getRiskItem("A new dependency").queryByText(/^\+/)).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Risk areas" }).querySelector("button button")).toBeNull();
  });

  it("opens and closes a risk, and a click on its file doesn't open it", async () => {
    stubApi({ brief: createState(createBrief()) });
    const { onOpenFile } = renderOverview();
    await findSummary();
    const toggle = getToggle("The limit can be skipped");
    const item = getRiskItem("The limit can be skipped");

    fireEvent.click(item.getByRole("button", { name: "src/alerts/IndexAlerts.tsx" }));

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(onOpenFile).toHaveBeenCalledWith("src/alerts/IndexAlerts.tsx", null);

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(item.getByText(RISKS[0]!.explanation)).toBeInTheDocument();
    expect(item.getByRole("button", { name: "src/alerts/IndexAlerts.tsx" })).toHaveTextContent("src/alerts/");
    expect(item.getByRole("button", { name: "src/map/caller.ts" })).toHaveTextContent("src/map/");
    expect(item.queryByText("+1 file")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Risk areas" }).querySelector("button button")).toBeNull();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(item.queryByText(RISKS[0]!.explanation)).not.toBeInTheDocument();
  });

  it.each([
    [0, "No notable risks flagged."],
    [1, "The model named 1 risk, but none pointed to a file of this PR or its Blast Radius map. Try again."],
    [3, "The model named 3 risks, but none pointed to a file of this PR or its Blast Radius map. Try again."],
  ])("without a risk left of %i named says: %s", async (named, text) => {
    stubApi({ brief: createState(createBrief({ risks: [], risks_named: named })) });
    renderOverview();
    await findSummary();

    expect(getRisks().getByText(text)).toBeInTheDocument();
  });
});

describe("PrOverview — Review focus (AC-16, AC-17, AC-58)", () => {
  it("lists the items in the model's order with their number, name and line, folder and reason", async () => {
    stubApi({ brief: createState(createBrief()) });
    const { onOpenFile } = renderOverview();
    await findSummary();

    expect(getFocus().getByText("3")).toBeInTheDocument();
    const buttons = getFocus().getAllByRole("button");
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toHaveAccessibleName(/^src\/alerts\/IndexAlerts\.tsx:12 /);
    expect(buttons[1]).toHaveAccessibleName(/^src\/map\/caller\.ts:8 /);
    expect(buttons[0]).toHaveTextContent(/IndexAlerts\.tsx:12 src\/alerts\/Check the limit\./);
    // A file in the root has no folder.
    expect(buttons[2]!.textContent).toBe("package.json:3 package.json:3Check the version.");

    fireEvent.click(buttons[0]!);

    expect(onOpenFile).toHaveBeenCalledWith("src/alerts/IndexAlerts.tsx", 12);
  });

  it.each([
    [0, "No starting point named."],
    [1, "The model named 1 item, but none pointed to a file or line of this PR or its Blast Radius map. Try again."],
    [3, "The model named 3 items, but none pointed to a file or line of this PR or its Blast Radius map. Try again."],
  ])("without an item left of %i named says: %s", async (named, text) => {
    stubApi({ brief: createState(createBrief({ review_focus: [], review_focus_named: named })) });
    renderOverview();
    await findSummary();

    expect(getFocus().getByText(text)).toBeInTheDocument();
  });
});

describe("PrOverview — a file that isn't in the PR (AC-21)", () => {
  const BLOB = "https://github.com/acme/api/blob";
  const MESSAGE = "File not in this PR's diff";

  function getLink(): HTMLElement {
    return screen.getByRole("link", { name: "Open on GitHub" });
  }

  function getAnnouncement(path: string): HTMLElement {
    return screen.getByText(`${MESSAGE}: ${path}`);
  }

  it("shows a message with a link under the clicked item, one at a time, and tells screen readers", async () => {
    stubApi({ brief: createState(createBrief()) });
    const { onOpenFile } = renderOverview();
    await findSummary();

    // A map file of a Review focus item: the indexed commit, with the line.
    fireEvent.click(within(getFocusItem(1)).getByRole("button"));

    expect(within(getFocusItem(1)).getByText(MESSAGE)).toBeInTheDocument();
    expect(getLink()).toHaveAttribute("href", `${BLOB}/index999/src/map/caller.ts#L8`);
    expect(getLink()).toHaveAttribute("target", "_blank");
    expect(onOpenFile).not.toHaveBeenCalled();
    const announcement = getAnnouncement("src/map/caller.ts");
    expect(announcement.closest('[role="status"]')).not.toBeNull();

    // The same item again is a new element, so that it's read again.
    fireEvent.click(within(getFocusItem(1)).getByRole("button"));
    expect(getAnnouncement("src/map/caller.ts")).not.toBe(announcement);
    expect(getAnnouncement("src/map/caller.ts").closest('[role="status"]')).not.toBeNull();

    // A click elsewhere on the page keeps it.
    fireEvent.click(screen.getByText(PR.body!));
    fireEvent.click(getToggle("A small thing"));
    expect(screen.getAllByText(MESSAGE)).toHaveLength(1);

    // A risk's file: no line. Another file than the map's: the brief's commit.
    fireEvent.click(getRiskItem("A small thing").getByRole("button", { name: "src/gone.ts" }));
    expect(screen.getAllByText(MESSAGE)).toHaveLength(1);
    expect(getRiskItem("A small thing").getByText(MESSAGE)).toBeInTheDocument();
    expect(getLink()).toHaveAttribute("href", `${BLOB}/head5678/src/gone.ts`);
    expect(getAnnouncement("src/gone.ts")).toBeInTheDocument();

    fireEvent.click(getToggle("The limit can be skipped"));
    fireEvent.click(getRiskItem("The limit can be skipped").getByRole("button", { name: "src/map/caller.ts" }));
    expect(getLink()).toHaveAttribute("href", `${BLOB}/index999/src/map/caller.ts`);

    // A file of the PR opens, and the message goes.
    fireEvent.click(within(getFocusItem(0)).getByRole("button"));
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    expect(onOpenFile).toHaveBeenCalledWith("src/alerts/IndexAlerts.tsx", 12);
  });

  it("also shows it under the closed row of a risk, goes with a new brief, and has no link without a commit", async () => {
    const server = stubApi({ brief: createState(createBrief({ indexed_sha: null })) });
    renderOverview();
    await findSummary();

    fireEvent.click(getRiskItem("A small thing").getByRole("button", { name: "src/gone.ts" }));
    expect(getRiskItem("A small thing").getByText(MESSAGE)).toBeInTheDocument();
    expect(getToggle("A small thing")).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(within(getFocusItem(1)).getByRole("button"));
    expect(within(getFocusItem(1)).getByText(MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open on GitHub" })).not.toBeInTheDocument();

    server.brief = createState(createBrief({ generated_at: "2000-01-02T00:00:00.000Z" }));
    await reloadBrief();

    await waitFor(() => {
      expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    });
    expect(screen.queryByText(`${MESSAGE}: src/map/caller.ts`)).not.toBeInTheDocument();
  });
});

describe("PrOverview — while a brief is generated (AC-25)", () => {
  it("shows placeholders for the first brief, with a disabled button, and announces the start", async () => {
    stubApi();
    renderOverview();
    await screen.findByText("No brief yet");
    const status = getBriefCard().getByRole("status");
    expect(status).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole("button", { name: "Generate brief" }));

    expect(await getBriefCard().findByRole("button", { name: /Generating the brief…/ })).toBeDisabled();
    expect(status).toHaveTextContent("Generating the brief…");
    expect(getBriefCard().getByRole("status")).toBe(status);
    expect(getRisks().queryByText("No notable risks flagged.")).not.toBeInTheDocument();
    expect(getRisks().queryByRole("listitem")).not.toBeInTheDocument();
    expect(getFocus().queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Intent" })).toBeInTheDocument();
  });

  it("keeps the old brief on screen during a refresh", async () => {
    const server = stubApi({ brief: createState(createBrief()) });
    renderOverview();
    await findSummary();

    fireEvent.click(getBriefCard().getByRole("button", { name: "Refresh brief" }));

    expect(await getBriefCard().findByRole("button", { name: "Updating the brief…" })).toBeDisabled();
    expect(getBriefCard().getByRole("status")).toHaveTextContent("Updating the brief…");
    expect(getBriefCard().getByText("Limits the public API.")).toBeInTheDocument();
    expect(getFocus().getAllByRole("listitem")).toHaveLength(3);
    expect(server.posts).toBe(1);
  });

  it("says so also after a reload, polls until the generation has ended and then stops", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubApi({ brief: createState(null, { is_generating: true }) });
    renderOverview();
    expect(await screen.findByRole("button", { name: /Generating the brief…/ })).toBeDisabled();

    server.brief = createState(createBrief());
    await act(() => vi.advanceTimersByTimeAsync(4_100));
    expect(await findSummary()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh brief" })).toBeEnabled();
    const reads = server.briefReads;

    await act(() => vi.advanceTimersByTimeAsync(12_000));

    expect(reads).toBe(2);
    expect(server.briefReads).toBe(reads);
  });

  it("enables the button again when the state can no longer be read", async () => {
    const server = stubApi({ brief: createState(createBrief(), { is_generating: true }) });
    renderOverview();
    expect(await screen.findByRole("button", { name: "Updating the brief…" })).toBeDisabled();

    server.briefStatus = 500;
    await reloadBrief();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Refresh brief" })).toBeEnabled();
    });
    expect(screen.getByText("Limits the public API.")).toBeInTheDocument();
  });
});
