import { describe, it, expect, afterEach, vi } from "vitest";
import { useState, type ReactNode } from "react";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { ConventionCandidate, ConventionsOverview } from "@devdigest/shared";
import { ConventionsView } from "./ConventionsView";

const push = vi.fn();
const replace = vi.fn();
let searchString = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => "/repos/r1/conventions",
  useSearchParams: () => new URLSearchParams(searchString),
}));

// The app shell needs the whole app's providers; the page content is what's tested.
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => {
    return <>{children}</>;
  },
}));

const repoState = vi.hoisted(() => {
  return { isNotFound: false };
});
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ activeRepo: { full_name: "acme/payments-api" } }),
  useRepoNotFound: () => repoState.isNotFound,
}));

function buildConvention(id: string, overrides: Partial<ConventionCandidate> = {}): ConventionCandidate {
  return {
    id,
    rule: `Rule ${id}`,
    category: "api layer",
    evidence_path: `src/${id}.ts`,
    evidence_snippet: `call(${id});`,
    evidence_start_line: 1,
    evidence_end_line: 1,
    evidence_commit_sha: null,
    confidence: 0.5,
    status: "pending",
    ...overrides,
  };
}

function buildOverview(candidates: ConventionCandidate[]): ConventionsOverview {
  return { candidates, last_scan: { sample_count: 12, scanned_at: new Date(Date.now() - 19 * 60_000).toISOString() } };
}

const NEVER_SCANNED: ConventionsOverview = { candidates: [], last_scan: null };

const fetchMock = vi.fn();

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  push.mockClear();
  replace.mockClear();
  searchString = "";
  repoState.isNotFound = false;
  vi.unstubAllGlobals();
});

function respondJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** Answers GET with `overview`; the scan stays pending until the test settles it. */
function stubApi(overview: ConventionsOverview) {
  let finishScan: (response: Response) => void = () => {};

  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/repos/r1/conventions/extract") && init?.method === "POST") {
      return new Promise<Response>((resolve) => {
        finishScan = resolve;
      });
    }

    if (init?.method === "PUT") {
      const id = url.split("/").at(-1);
      const candidate = overview.candidates.find((item) => {
        return item.id === id;
      });

      return respondJson({ ...candidate, ...JSON.parse(String(init.body)) });
    }

    return respondJson(overview);
  });
  vi.stubGlobal("fetch", fetchMock);

  return {
    finishScan: async (response: Response) => {
      await act(async () => {
        finishScan(response);
      });
    },
  };
}

/**
 * Lets a response that was just read finish: the read resolves in microtasks,
 * then TanStack Query hands the result to React in a 0 ms timer. Two timers
 * in a row always run after it, whatever the machine's speed.
 */
async function flushScheduledUpdates() {
  for (let round = 0; round < 2; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

function countScanRequests(): number {
  return fetchMock.mock.calls.filter(([url]) => {
    return String(url).endsWith("/extract");
  }).length;
}

/** Unmounts and remounts the view under the same query client, like leaving the page. */
function PageWithNavigation() {
  const [isOnPage, setIsOnPage] = useState(true);

  const handleNavigate = () => {
    setIsOnPage(!isOnPage);
  };

  return (
    <>
      <button onClick={handleNavigate}>Navigate</button>
      {isOnPage && <ConventionsView repoId="r1" />}
    </>
  );
}

describe("ConventionsView", () => {
  it("offers a first scan, shows its progress and then the cards", async () => {
    const api = stubApi(NEVER_SCANNED);
    renderWithProviders(<ConventionsView repoId="r1" />);

    expect(await screen.findByText("No conventions extracted yet")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create skill" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Run extraction" }));

    const scanningButton = await screen.findByRole("button", { name: "Scanning…" });
    expect(scanningButton).toBeDisabled();
    expect(screen.getByText(/This can take a minute or two\./)).toHaveAttribute("role", "status");

    fireEvent.click(scanningButton);

    await api.finishScan(respondJson(buildOverview([buildConvention("a"), buildConvention("b")])));

    expect(await screen.findAllByRole("article")).toHaveLength(2);
    // Counted after the scan has answered: a second request would have been sent by now.
    expect(countScanRequests()).toBe(1);
    expect(screen.getByText("Detected from 12 sample files · last scan 19m ago")).toBeInTheDocument();
    expect(screen.getByText("0 of 2 accepted")).toBeInTheDocument();
  });

  it("keeps the old cards, locked, during a re-scan, then shows why it failed with Retry", async () => {
    searchString = "tab=accepted";
    const api = stubApi(buildOverview([buildConvention("a", { status: "accepted" })]));
    renderWithProviders(<ConventionsView repoId="r1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Re-scan" }));

    expect(await screen.findByRole("button", { name: "Scanning…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Create skill" })).toBeDisabled();

    const rejectButton = within(screen.getByRole("article", { name: "Rule a" })).getByRole("button", { name: "Reject" });
    expect(rejectButton).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(rejectButton);

    await api.finishScan(respondJson({ error: { code: "external_service_error", message: "Model failed" } }, 502));

    expect(await screen.findByRole("button", { name: "Re-scan" })).toBeEnabled();
    expect(screen.getByRole("article", { name: "Rule a" })).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([, init]) => {
        return init?.method === "PUT";
      }),
    ).toBe(false);

    const errorPanel = screen.getByRole("alert");
    expect(errorPanel).toHaveTextContent("Scan failed");
    expect(errorPanel).toHaveTextContent("Model failed");

    fireEvent.click(within(errorPanel).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: "Scanning…" })).toBeDisabled();
    expect(screen.queryByText("Scan failed")).not.toBeInTheDocument();
    expect(countScanRequests()).toBe(2);
  });

  it("still shows a running scan, and its result, after leaving the page and coming back", async () => {
    const api = stubApi(NEVER_SCANNED);
    renderWithProviders(<PageWithNavigation />);

    fireEvent.click(await screen.findByRole("button", { name: "Run extraction" }));
    await screen.findByRole("button", { name: "Scanning…" });

    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    expect(screen.queryByText(/Conventions in/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));

    expect(await screen.findByRole("button", { name: "Scanning…" })).toBeDisabled();

    await api.finishScan(respondJson(buildOverview([buildConvention("a")])));

    expect(await screen.findByRole("article", { name: "Rule a" })).toBeInTheDocument();
  });

  it("says when a scan found nothing, and allows another one", async () => {
    stubApi(buildOverview([]));
    renderWithProviders(<ConventionsView repoId="r1" />);

    expect(await screen.findByText("No conventions found")).toBeInTheDocument();
    expect(screen.getByText(/in 12 sample files/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-scan" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Run extraction" })).not.toBeInTheDocument();
  });

  it("enables Create skill after an accept, and merges only accepted conventions", async () => {
    stubApi(buildOverview([buildConvention("a"), buildConvention("b"), buildConvention("c", { status: "rejected" })]));
    renderWithProviders(<ConventionsView repoId="r1" />);

    const card = await screen.findByRole("article", { name: "Rule a" });
    expect(screen.getByRole("button", { name: "Create skill" })).toBeDisabled();

    fireEvent.click(within(card).getByRole("button", { name: "Accept" }));

    expect(await screen.findByText("1 of 3 accepted")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create skill" }));

    const bodyField = within(screen.getByRole("dialog")).getByRole<HTMLTextAreaElement>("textbox", {
      name: "Skill body",
    });
    expect(bodyField.value).toContain("Rule a");
    expect(bodyField.value).not.toContain("Rule b");
    expect(bodyField.value).not.toContain("Rule c");
  });

  it("loads the current list when a card was replaced by a scan elsewhere", async () => {
    let isReplaced = false;
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        isReplaced = true;

        return respondJson({ error: { code: "not_found", message: "Convention not found" } }, 404);
      }

      return respondJson(buildOverview([buildConvention(isReplaced ? "new" : "old")]));
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<ConventionsView repoId="r1" />);

    fireEvent.click(within(await screen.findByRole("article", { name: "Rule old" })).getByRole("button", { name: "Accept" }));

    expect(await screen.findByRole("article", { name: "Rule new" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Rule old" })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Moved/)).not.toBeInTheDocument();
  });

  it("keeps a decision when a list request from before it answers late", async () => {
    let answerList: (response: Response) => void = () => {};
    const overview = buildOverview([buildConvention("a")]);
    const lateResponse = respondJson(overview);
    const readLateResponse = vi.spyOn(lateResponse, "json");
    stubApi(overview);
    renderWithProviders(<PageWithNavigation />);
    await screen.findByRole("article", { name: "Rule a" });

    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        answerList = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(await screen.findByText("1 of 1 accepted")).toBeInTheDocument();
    answerList(lateResponse);
    await waitFor(() => {
      expect(readLateResponse).toHaveBeenCalled();
    });
    await flushScheduledUpdates();

    expect(screen.getByText("1 of 1 accepted")).toBeInTheDocument();
  });

  it("splits the cards into status tabs, and a decision moves a card out with the focus on the next one", async () => {
    stubApi(
      buildOverview([
        buildConvention("a"),
        buildConvention("b"),
        buildConvention("c", { status: "accepted" }),
        buildConvention("d", { status: "rejected" }),
      ]),
    );
    renderWithProviders(<ConventionsView repoId="r1" />);

    expect(await screen.findByRole("article", { name: "Rule a" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Rule b" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Rule c" })).not.toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Rule d" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pending 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accepted 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rejected 1" })).toBeInTheDocument();

    expect(screen.getByRole("list", { name: "Pending conventions" })).toBeInTheDocument();

    // A click focuses the button in a browser; fireEvent doesn't, so focus it first.
    const acceptA = within(screen.getByRole("article", { name: "Rule a" })).getByRole("button", { name: "Accept" });
    acceptA.focus();
    fireEvent.click(acceptA);

    expect(await screen.findByRole("button", { name: "Accepted 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pending 1" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Rule a" })).not.toBeInTheDocument();
    expect(screen.getByText("Moved “Rule a” to Accepted")).toBeInTheDocument();
    const acceptB = within(screen.getByRole("article", { name: "Rule b" })).getByRole("button", { name: "Accept" });
    expect(acceptB).toHaveFocus();

    // A second move to the same tab is announced too.
    fireEvent.click(acceptB);
    expect(await screen.findByText("Moved “Rule b” to Accepted")).toBeInTheDocument();
    expect(screen.getByText("All decided. Create the skill from the Accepted tab.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pending 0" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Rejected 1" }));
    expect(replace).toHaveBeenCalledWith("/repos/r1/conventions?tab=rejected");
  });

  it("doesn't take the focus back when the user has moved on before the decision is saved", async () => {
    let answerDecision: (response: Response) => void = () => {};
    stubApi(buildOverview([buildConvention("a"), buildConvention("b")]));
    renderWithProviders(<ConventionsView repoId="r1" />);

    const acceptA = within(await screen.findByRole("article", { name: "Rule a" })).getByRole("button", { name: "Accept" });
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        answerDecision = resolve;
      }),
    );
    acceptA.focus();
    fireEvent.click(acceptA);
    await waitFor(() => {
      expect(acceptA).toHaveAttribute("aria-disabled", "true");
    });

    const editB = within(screen.getByRole("article", { name: "Rule b" })).getByRole("button", { name: "Edit rule" });
    editB.focus();
    await act(async () => {
      answerDecision(respondJson({ ...buildConvention("a"), status: "accepted" }));
    });

    expect(await screen.findByText("Moved “Rule a” to Accepted")).toBeInTheDocument();
    expect(editB).toHaveFocus();
  });

  it("opens Pending for an unknown tab in the URL", async () => {
    searchString = "tab=bogus";
    stubApi(buildOverview([buildConvention("a"), buildConvention("b", { status: "accepted" })]));
    renderWithProviders(<ConventionsView repoId="r1" />);

    expect(await screen.findByRole("article", { name: "Rule a" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Pending conventions" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Rule b" })).not.toBeInTheDocument();
  });

  it("opens the tab from the URL, says when it's empty, and focuses the tabs when the last card leaves", async () => {
    searchString = "tab=rejected";
    stubApi(buildOverview([buildConvention("a", { status: "rejected" }), buildConvention("b")]));
    renderWithProviders(<ConventionsView repoId="r1" />);

    const card = await screen.findByRole("article", { name: "Rule a" });
    expect(screen.queryByRole("article", { name: "Rule b" })).not.toBeInTheDocument();

    const rejectA = within(card).getByRole("button", { name: "Reject" });
    rejectA.focus();
    fireEvent.click(rejectA);

    expect(await screen.findByText("Nothing rejected.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pending 2" })).toBeInTheDocument();
    expect(screen.getByText("Moved “Rule a” to Pending")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pending 2" })).toHaveFocus();
  });

  it("switches to the Pending tab after a re-scan", async () => {
    searchString = "tab=accepted";
    const api = stubApi(buildOverview([buildConvention("a", { status: "accepted" })]));
    renderWithProviders(<ConventionsView repoId="r1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Re-scan" }));
    await screen.findByRole("button", { name: "Scanning…" });
    expect(replace).not.toHaveBeenCalled();
    await api.finishScan(respondJson(buildOverview([buildConvention("a", { status: "accepted" }), buildConvention("b")])));

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith("/repos/r1/conventions?tab=pending");
    });
  });

  it("shows a load error with a retry", async () => {
    fetchMock.mockResolvedValueOnce(respondJson({ error: { code: "internal", message: "Boom" } }, 500));
    fetchMock.mockResolvedValueOnce(respondJson(buildOverview([buildConvention("a")])));
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<ConventionsView repoId="r1" />);

    expect(await screen.findByText("Could not load conventions.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("article", { name: "Rule a" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("Could not load conventions.")).not.toBeInTheDocument();
    });
  });

  it("shows the unknown-repo state for a stale link", () => {
    repoState.isNotFound = true;
    stubApi(NEVER_SCANNED);
    renderWithProviders(<ConventionsView repoId="gone" />);

    expect(screen.getByText("No repo selected")).toBeInTheDocument();
    expect(screen.queryByText(/Conventions in/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run extraction" })).not.toBeInTheDocument();
  });
});
