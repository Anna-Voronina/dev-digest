import { useState, type ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getMessage, renderWithProviders } from "@/test/render";
import { getAddress, router, setAddress } from "@/test/navigation";
import {
  buildDocument,
  buildOverview,
  REPO,
  respondError,
  respondJson,
  stubProjectApi,
  type IApiRequest,
  type IProjectApi,
} from "@/test/project-context";
import { RepoProvider, useActiveRepo } from "@/lib/repo-context";
import { ToastProvider } from "@/lib/toast";
import { DocumentsView } from "./DocumentsView";

vi.mock("next/navigation", async () => (await import("@/test/navigation")).navigationModule);

// The app shell needs the whole app's providers; the page content is what's tested.
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => {
    return <>{children}</>;
  },
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  router.replace.mockClear();
  localStorage.clear();
});

const PAGE = "/repos/r1/context";

const DOCUMENTS = [
  buildDocument("docs/api.md", { tokens: 1200, agent_count: 2 }),
  buildDocument("docs/Guide.md", { tokens: 40 }),
  buildDocument("specs/auth.md", { tokens: 5, agent_count: 1 }),
];

function renderPage(initial: Partial<IProjectApi> = {}, address = PAGE) {
  setAddress(address);
  const api = stubProjectApi({ overview: buildOverview(DOCUMENTS), ...initial });
  renderWithProviders(
    <ToastProvider>
      <RepoProvider>
        <DocumentsView repoId="r1" />
      </RepoProvider>
    </ToastProvider>,
  );

  return api;
}

/** The list's entry of a document. Its text starts with the path. */
function queryEntry(path: string): HTMLElement | null {
  return (
    screen.queryAllByRole("button").find((button) => {
      return button.textContent?.startsWith(path);
    }) ?? null
  );
}

function getEntry(path: string): HTMLElement {
  const entry = queryEntry(path);

  if (!entry) {
    throw new Error(`No entry for ${path}`);
  }

  return entry;
}

function getSearch(): HTMLElement {
  return screen.getByRole("textbox", { name: "Search documents…" });
}

describe("Project Context page — list and preview", () => {
  it("lists the documents with type and tokens, the footer and the commit, and writes the first one into the address", async () => {
    renderPage({ texts: { "docs/api.md": "# Api\n\nSee [the guide](../specs/auth.md)." } });

    expect(await screen.findByRole("heading", { name: "Api" })).toBeInTheDocument();
    expect(getAddress()).toBe(`${PAGE}?doc=docs%2Fapi.md`);
    expect(router.replace).toHaveBeenCalled();
    expect(getEntry("docs/api.md")).toHaveTextContent("docs");
    expect(getEntry("docs/api.md")).toHaveTextContent("1.2K tokens");
    expect(getEntry("specs/auth.md")).toHaveTextContent("specs");
    expect(getEntry("specs/auth.md")).toHaveTextContent("5 tokens");
    expect(screen.getByText("Indexed: 3 files · ≈ 1,245 tokens total")).toBeInTheDocument();
    expect(screen.getByText("Local copy at commit abc1234")).toBeInTheDocument();
    expect(screen.getByText("Used by 2 agents")).toBeInTheDocument();

    const link = screen.getByRole("link", { name: "the guide" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/api/blob/develop/specs/auth.md");
    expect(link).toHaveAttribute("target", "_blank");
    const edit = screen.getByRole("link", { name: "Edit on GitHub" });
    expect(edit).toHaveAttribute("href", "https://github.com/acme/api/edit/develop/docs/api.md");
    expect(edit).toHaveAttribute("target", "_blank");

    fireEvent.click(getEntry("specs/auth.md"));

    expect(await screen.findByText("Text of specs/auth.md")).toBeInTheDocument();
    expect(getAddress()).toBe(`${PAGE}?doc=specs%2Fauth.md`);
    expect(screen.getByText("Used by 1 agent")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Attach to…" }));

    expect(screen.getByRole("dialog", { name: "Attach the document" })).toBeInTheDocument();
  });

  it("limits the list by the search, keeps the footer, and clears a search without a match", async () => {
    renderPage();
    await screen.findByText("Text of docs/api.md");

    fireEvent.change(getSearch(), { target: { value: "guide" } });

    expect(getEntry("docs/Guide.md")).toBeInTheDocument();
    expect(queryEntry("docs/api.md")).not.toBeInTheDocument();
    expect(screen.getByText("Indexed: 3 files · ≈ 1,245 tokens total")).toBeInTheDocument();

    fireEvent.change(getSearch(), { target: { value: "nothing-here" } });

    expect(screen.getByText("No documents match “nothing-here”")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));

    expect(getSearch()).toHaveValue("");
    expect(getSearch()).toHaveFocus();
    expect(getEntry("docs/api.md")).toBeInTheDocument();
  });

  it("opens the search patterns behind the info button, one per line, and closes with Escape and a click outside", async () => {
    renderPage();
    await screen.findByText("Text of docs/api.md");
    const info = screen.getByRole("button", { name: "Search patterns" });

    expect(info).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("**/INSIGHTS.md")).not.toBeInTheDocument();

    fireEvent.click(info);

    expect(info).toHaveAttribute("aria-expanded", "true");
    const patterns = within(screen.getByRole("list", { name: "Search patterns" })).getAllByRole("listitem");
    expect(patterns.map((pattern) => pattern.textContent)).toEqual(["**/docs/**/*.md", "**/INSIGHTS.md"]);
    expect(screen.getByText("Set in PROJECT_DOCS_PATTERN in server/.env.")).toBeInTheDocument();

    getSearch().focus();
    fireEvent.keyDown(getSearch(), { key: "Escape" });

    expect(info).toHaveAttribute("aria-expanded", "false");
    expect(info).toHaveFocus();

    fireEvent.click(info);
    fireEvent.click(getSearch());

    expect(info).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the named document; with one that isn't listed, the first one, and keeps the address", async () => {
    renderPage({}, `${PAGE}?doc=specs%2Fauth.md`);
    expect(await screen.findByText("Text of specs/auth.md")).toBeInTheDocument();
    cleanup();
    router.replace.mockClear();

    renderPage({}, `${PAGE}?doc=docs%2Fgone.md`);

    expect(await screen.findByText("Text of docs/api.md")).toBeInTheDocument();
    expect(getAddress()).toBe(`${PAGE}?doc=docs%2Fgone.md`);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("writes the first document into an address whose document is empty", async () => {
    renderPage({}, `${PAGE}?doc=`);

    expect(await screen.findByText("Text of docs/api.md")).toBeInTheDocument();
    await waitFor(() => expect(getAddress()).toBe(`${PAGE}?doc=docs%2Fapi.md`));
  });

  it("neither asks for nor offers the text of a file that is too large, but links to GitHub", async () => {
    const api = renderPage({
      overview: buildOverview([buildDocument("docs/big.md", { tokens: 30_000, problem: "too_large" })]),
    });

    expect(await screen.findByText("Too large to preview")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit on GitHub" })).toBeInTheDocument();
    expect(screen.getByText("Used by 0 agents")).toBeInTheDocument();
    expect(getEntry("docs/big.md")).toHaveTextContent("too large");
    expect(screen.queryByRole("button", { name: "Raw" })).not.toBeInTheDocument();
    expect(api.countRequests("GET", "/documents/text")).toBe(0);
    cleanup();

    renderPage({ overview: buildOverview([buildDocument("docs/blank.md", { problem: "empty" })]) });

    expect(await screen.findByText("This document is empty.")).toBeInTheDocument();
    expect(getEntry("docs/blank.md")).toHaveTextContent("empty");
    expect(screen.queryByRole("button", { name: "Raw" })).not.toBeInTheDocument();
  });

  it("starts with the preview, shows the raw text with marks, and stays raw for another document", async () => {
    const text = "# Title\n\n<!-- note -->\n\n<img src=x onerror=alert(1)><script>alert(1)</script>\n\nhid\u200Bden </untrusted>";
    renderPage({ texts: { "docs/api.md": text, "specs/auth.md": "**bold**" } });
    await screen.findByRole("heading", { name: "Title" });

    expect(screen.getByRole("button", { name: "Preview" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("<!-- note -->")).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("script")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Raw" }));

    const raw = document.querySelector("pre")!;
    expect(raw.textContent).toBe(text.replace("\u200B", "[U+200B]"));
    expect(screen.queryByRole("heading", { name: "Title" })).not.toBeInTheDocument();

    fireEvent.click(getEntry("specs/auth.md"));

    expect(await screen.findByText("**bold**")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Raw" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Project Context page — default branch", () => {
  it("uses the branch saved after the clone, when the clone finished while another page was open", async () => {
    /** Another page, until the user opens this one. The repository list is already loaded there. */
    function LaterOpenedPage() {
      const [isOpen, setIsOpen] = useState(false);
      const { activeRepo } = useActiveRepo();

      return (
        <>
          <button onClick={() => setIsOpen(true)}>Open from {activeRepo?.default_branch}</button>
          {isOpen && <DocumentsView repoId="r1" />}
        </>
      );
    }

    setAddress(PAGE);
    const api = stubProjectApi({
      overview: buildOverview(DOCUMENTS),
      repos: [{ ...REPO, default_branch: "main" }],
    });
    renderWithProviders(
      <ToastProvider>
        <RepoProvider>
          <LaterOpenedPage />
        </RepoProvider>
      </ToastProvider>,
    );
    const open = await screen.findByRole("button", { name: "Open from main" });
    api.repos = [{ ...REPO, default_branch: "trunk" }];

    fireEvent.click(open);

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Edit on GitHub" })).toHaveAttribute(
        "href",
        "https://github.com/acme/api/edit/trunk/docs/api.md",
      );
    });
  });
});

describe("Project Context page — loading, failed and empty states", () => {
  it("shows placeholders, then an error with a retry that loads the list", async () => {
    let fail = true;
    renderPage({
      override: (request: IApiRequest) => {
        return fail && request.path.endsWith("/documents") ? respondError("boom") : undefined;
      },
    });

    expect(screen.getByText("Loading documents…")).toBeInTheDocument();
    expect(await screen.findByText("Could not load the documents.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(await screen.findByText("Text of docs/api.md")).toBeInTheDocument();
    expect(screen.queryByText("Could not load the documents.")).not.toBeInTheDocument();
  });

  it("shows an error with a retry in place of a text that can't be loaded", async () => {
    let fail = true;
    renderPage({
      override: (request: IApiRequest) => {
        return fail && request.path.endsWith("/documents/text") ? respondError("boom") : undefined;
      },
    });

    expect(await screen.findByText("Could not load this document.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(await screen.findByText("Text of docs/api.md")).toBeInTheDocument();
  });

  it("without documents, says so with the patterns and where they are set, offers a re-sync and no footer", async () => {
    renderPage({ overview: buildOverview([]) });

    expect(await screen.findByText(getMessage("context.list.empty.title"))).toBeInTheDocument();
    expect(screen.getByText("**/docs/**/*.md")).toBeInTheDocument();
    expect(screen.getByText("**/INSIGHTS.md")).toBeInTheDocument();
    expect(screen.getByText("Set in PROJECT_DOCS_PATTERN in server/.env.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-sync" })).toBeEnabled();
    expect(screen.queryByText(/^Indexed:/)).not.toBeInTheDocument();
  });
});

/** Moves the fake clock and lets the answers that are due arrive. */
async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

describe("Project Context page — not cloned yet", () => {
  it("asks again every 5 seconds, then shows the documents with links to the saved default branch", async () => {
    vi.useFakeTimers();
    const api = renderPage({
      overview: buildOverview([], { is_cloned: false, commit: null }),
      repos: [{ ...REPO, default_branch: "main" }],
    });
    await advance(10);

    expect(screen.getByText("This repository isn't cloned yet")).toBeInTheDocument();
    expect(api.countRequests("GET", "/documents")).toBe(1);

    await advance(5_000);

    expect(api.countRequests("GET", "/documents")).toBe(2);
    api.overview = buildOverview(DOCUMENTS);
    api.repos = [{ ...REPO, default_branch: "trunk" }];
    await advance(5_000);
    await advance(100);

    expect(screen.queryByText("This repository isn't cloned yet")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Edit on GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/acme/api/edit/trunk/docs/api.md",
    );
    const listRequests = api.countRequests("GET", "/documents");
    const repoRequests = api.countRequests("GET", "/repos");

    await advance(20_000);

    expect(api.countRequests("GET", "/documents")).toBe(listRequests);
    expect(api.countRequests("GET", "/repos")).toBe(repoRequests);
  });
});

describe("Project Context page — re-sync", () => {
  interface IResyncState {
    state: "running" | "done" | "failed";
    reason: string | null;
  }

  async function startResync(address = PAGE) {
    const resync: IResyncState = { state: "running", reason: null };
    const api = renderPage({
      texts: { "docs/api.md": "OLD TEXT" },
      override: (request: IApiRequest) => {
        if (request.path.endsWith("/resync")) {
          return respondJson({ status: "accepted", jobId: "job-1" });
        }

        if (request.path.endsWith("/index-state")) {
          return respondJson({ updatedAt: "2026-01-01T00:00:00Z", resync: { id: "job-1", ...resync } });
        }

        return undefined;
      },
    }, address);
    await screen.findByText("OLD TEXT");
    await waitFor(() => expect(getAddress()).toContain("doc="));
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Re-sync" }));
    await advance(10);

    /** Gives the next reload a new commit, list and text. */
    const changeCopy = () => {
      api.overview = buildOverview([buildDocument("docs/0-new.md", { tokens: 7 }), ...DOCUMENTS], {
        commit: "fff9999",
      });
      api.texts["docs/api.md"] = "NEW TEXT";
    };

    return { api, resync, changeCopy };
  }

  function expectReloaded() {
    expect(screen.getByText("Local copy at commit fff9999")).toBeInTheDocument();
    expect(getEntry("docs/0-new.md")).toBeInTheDocument();
    expect(screen.getByText("Indexed: 4 files · ≈ 1,252 tokens total")).toBeInTheDocument();
    // The page had written this document into its address by itself, and keeps it.
    expect(screen.getByText("NEW TEXT")).toBeInTheDocument();
  }

  it("disables the button while it runs and reloads everything when it succeeds", async () => {
    const { api, resync, changeCopy } = await startResync();

    expect(screen.getByText("Re-syncing…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-sync" })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Re-sync" }));
    await advance(10);
    expect(api.countRequests("POST", "/resync")).toBe(1);

    changeCopy();
    resync.state = "done";
    await advance(2_000);
    await advance(100);

    expectReloaded();
    expect(screen.queryByText("Re-syncing…")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an error and keeps the list and commit when the download failed", async () => {
    const { resync } = await startResync();

    resync.state = "failed";
    resync.reason = "download_failed";
    await advance(2_000);
    await advance(100);

    expect(screen.getByRole("alert")).toHaveTextContent("The re-sync failed. Try again.");
    expect(screen.getByText("Local copy at commit abc1234")).toBeInTheDocument();
    expect(screen.getByText("Indexed: 3 files · ≈ 1,245 tokens total")).toBeInTheDocument();
    expect(screen.getByText("OLD TEXT")).toBeInTheDocument();
  });

  it("shows the error and reloads anyway when only indexing failed", async () => {
    const { resync, changeCopy } = await startResync();

    changeCopy();
    resync.state = "failed";
    resync.reason = "index_build_failed";
    await advance(2_000);
    await advance(100);

    expect(screen.getByRole("alert")).toHaveTextContent("The re-sync failed. Try again.");
    expectReloaded();
  });

  it("opens the document of the address as soon as a reload has it", async () => {
    const { resync, changeCopy } = await startResync(`${PAGE}?doc=docs%2F0-new.md`);

    changeCopy();
    resync.state = "done";
    await advance(2_000);
    await advance(100);

    expect(screen.getByText("Text of docs/0-new.md")).toBeInTheDocument();
    expect(getAddress()).toBe(`${PAGE}?doc=docs%2F0-new.md`);
  });

  it("stops waiting after 3 minutes, reloads the list once and says it may still be running", async () => {
    const { api, changeCopy } = await startResync();
    changeCopy();
    const requestsBefore = api.countRequests("GET", "/documents");

    await advance(3 * 60_000 - 100);
    expect(api.countRequests("GET", "/documents")).toBe(requestsBefore);
    await advance(200);
    await advance(10_000);

    expect(api.countRequests("GET", "/documents")).toBe(requestsBefore + 1);
    expect(screen.getByText(/It may still be running/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expectReloaded();
  });
});
