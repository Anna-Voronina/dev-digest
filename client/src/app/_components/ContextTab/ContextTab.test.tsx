import { useState } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { getMessage, renderWithProviders } from "@/test/render";
import { router, setAddress } from "@/test/navigation";
import {
  buildAgentAttachments,
  buildDocument,
  buildOverview,
  buildSkillAttachments,
  REPO,
  respondError,
  stubProjectApi,
  type IApiRequest,
  type IProjectApi,
} from "@/test/project-context";
import type { DocumentsOwnerType } from "@/domains/project-context/types";
import { RepoProvider, useActiveRepo } from "@/lib/repo-context";
import { ToastProvider } from "@/lib/toast";
import { ContextTab } from "./ContextTab";

vi.mock("next/navigation", async () => (await import("@/test/navigation")).navigationModule);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  router.push.mockClear();
  localStorage.clear();
});

const AGENT: DocumentsOwnerType = { kind: "agent", id: "a1", strategy: "single-pass" };
const SKILL: DocumentsOwnerType = { kind: "skill", id: "s1" };

const DOCUMENTS = [
  buildDocument("docs/a.md", { tokens: 100 }),
  buildDocument("docs/b.md", { tokens: 200 }),
  buildDocument("docs/big.md", { tokens: 30_000, problem: "too_large" }),
  buildDocument("docs/blank.md", { tokens: 1, problem: "empty" }),
  buildDocument("docs/shared.md", { tokens: 400, agent_count: 3 }),
  buildDocument("specs/c.md", { tokens: 800 }),
];

/** The agent has `specs/c.md` and `docs/a.md`; its skills add `shared.md`, `blank.md` and `b.md`. */
function buildAttachments(ownPaths: string[] = ["specs/c.md", "docs/a.md"]) {
  return {
    agents: [buildAgentAttachments("a1", "Reviewer", ownPaths, ["s2", "s1"])],
    skills: [
      buildSkillAttachments("s1", "breaking-change", ["docs/shared.md", "docs/a.md", "docs/blank.md"]),
      buildSkillAttachments("s2", "deprecation-policy", ["docs/shared.md", "docs/b.md"]),
    ],
  };
}

function renderTab(owner: DocumentsOwnerType = AGENT, initial: Partial<IProjectApi> = {}, isActive = true) {
  setAddress("/agents/a1");
  const api = stubProjectApi({
    overview: buildOverview(DOCUMENTS),
    attachments: buildAttachments(),
    ...initial,
  });
  renderWithProviders(
    <ToastProvider>
      <RepoProvider>
        <ContextTab isActive={isActive} owner={owner} />
      </RepoProvider>
    </ToastProvider>,
  );

  return api;
}

async function waitForRows() {
  await screen.findByRole("checkbox", { name: "Attach docs/a.md" });
}

function getCheckbox(path: string): HTMLElement {
  return screen.getByRole("checkbox", { name: `Attach ${path}` });
}

function getRow(path: string): HTMLElement {
  return getCheckbox(path).closest("li")!;
}

function getRowPaths(): string[] {
  return screen.getAllByRole("checkbox").map((checkbox) => {
    return checkbox.closest("label")!.textContent!.replace("Attach ", "");
  });
}

function getHandle(path: string): HTMLElement {
  return screen.getByRole("button", { name: `Reorder ${path}` });
}

function getSave(): HTMLElement {
  return screen.getByRole("button", { name: "Save documents" });
}

function getDiscard(): HTMLElement {
  return screen.getByRole("button", { name: "Discard" });
}

function getFilter(): HTMLElement {
  return screen.getByRole("textbox", { name: "Filter documents…" });
}

describe("Context tab of an agent", () => {
  it("lists attached, then the skills' documents, then the rest, each once, with their notes, marks and total", async () => {
    const api = renderTab();
    await waitForRows();

    expect(screen.getByRole("heading", { name: "Project context" })).toBeInTheDocument();
    expect(screen.getByText("Attached for acme/api")).toBeInTheDocument();
    expect(getRowPaths()).toEqual([
      "specs/c.md",
      "docs/a.md",
      // The agent's skill order: deprecation-policy, then breaking-change.
      "docs/shared.md",
      "docs/b.md",
      "docs/blank.md",
      "docs/big.md",
    ]);
    expect(screen.getByText("2 of 6 attached")).toBeInTheDocument();
    expect(getCheckbox("specs/c.md")).toBeChecked();
    expect(getCheckbox("docs/shared.md")).not.toBeChecked();
    expect(getRow("specs/c.md")).toHaveTextContent("c.md");
    expect(getRow("specs/c.md")).toHaveTextContent("specs");
    expect(getRow("specs/c.md")).toHaveTextContent("800 tokens");
    expect(within(getRow("specs/c.md")).getByRole("button", { name: "Preview specs/c.md" })).toBeEnabled();
    expect(getRow("docs/a.md")).toHaveTextContent("also from skill breaking-change, sent once");
    expect(getRow("docs/shared.md")).toHaveTextContent(
      "already sent through skills deprecation-policy, breaking-change",
    );
    expect(getRow("docs/b.md")).toHaveTextContent("already sent through skill deprecation-policy");
    expect(getRow("docs/blank.md")).toHaveTextContent("empty");
    expect(getRow("docs/blank.md")).toHaveTextContent("skill breaking-change has it, but reviews skip it");
    expect(getCheckbox("docs/blank.md")).toBeDisabled();
    expect(getRow("docs/big.md")).toHaveTextContent("too large");
    expect(getCheckbox("docs/big.md")).toBeDisabled();
    expect(getRow("specs/c.md")).not.toHaveTextContent("skill");
    // 800 + 100 own, 400 + 200 from the skills; the shared one and the empty one add nothing more.
    expect(screen.getByText("≈ 1.5K tokens")).toBeInTheDocument();
    expect(screen.queryByText("over 4K soft cap")).not.toBeInTheDocument();
    expect(screen.queryByText(/once per changed file/i)).not.toBeInTheDocument();
    expect(getSave()).toBeDisabled();
    expect(api.requests.filter((request) => request.method !== "GET")).toEqual([]);
  });

  it("puts a checked document last among the attached, moves an unchecked one back, and saves nothing before Save", async () => {
    const api = renderTab();
    await waitForRows();

    fireEvent.click(getCheckbox("docs/b.md"));

    expect(getRowPaths().slice(0, 3)).toEqual(["specs/c.md", "docs/a.md", "docs/b.md"]);
    expect(getRow("docs/b.md")).toHaveTextContent("also from skill deprecation-policy, sent once");
    expect(screen.getByText("3 of 6 attached")).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    fireEvent.click(getCheckbox("specs/c.md"));

    expect(getRowPaths()).toEqual([
      "docs/a.md",
      "docs/b.md",
      "docs/shared.md",
      "docs/blank.md",
      "docs/big.md",
      "specs/c.md",
    ]);
    expect(screen.getByText("≈ 700 tokens")).toBeInTheDocument();
    expect(api.countRequests("PUT", "/attachments")).toBe(0);

    fireEvent.click(getDiscard());

    expect(getCheckbox("specs/c.md")).toBeChecked();
    expect(getCheckbox("docs/b.md")).not.toBeChecked();
    expect(screen.getByText("≈ 1.5K tokens")).toBeInTheDocument();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();

    fireEvent.click(getCheckbox("docs/b.md"));
    fireEvent.click(getSave());

    expect(await screen.findByText("Documents saved")).toBeInTheDocument();
    const saved = api.requests.find((request) => request.method === "PUT")!;
    expect(saved.path).toBe("/repos/r1/agents/a1/attachments");
    expect(saved.body).toEqual({ paths: ["specs/c.md", "docs/a.md", "docs/b.md"] });
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(getSave()).toBeDisabled();
  });

  it("keeps the unsaved changes and names the reason when saving fails", async () => {
    renderTab(AGENT, {
      override: (request: IApiRequest) => {
        return request.method === "PUT"
          ? respondError('"docs/b.md" can\'t be attached: it is not in the repository.', 400)
          : undefined;
      },
    });
    await waitForRows();
    fireEvent.click(getCheckbox("docs/b.md"));

    fireEvent.click(getSave());

    expect(await screen.findByRole("alert")).toHaveTextContent('"docs/b.md" can\'t be attached');
    expect(getCheckbox("docs/b.md")).toBeChecked();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(getSave()).toBeEnabled();
  });

  /** Every save is refused because of one document. */
  function refuseSaves(request: IApiRequest) {
    return request.method === "PUT"
      ? respondError('"docs/b.md" can\'t be attached: it is not in the repository.', 400)
      : undefined;
  }

  it("drops the error of a refused save once the refused document is unchecked", async () => {
    renderTab(AGENT, { override: refuseSaves });
    await waitForRows();
    fireEvent.click(getCheckbox("docs/b.md"));
    fireEvent.click(getSave());
    expect(await screen.findByRole("alert")).toHaveTextContent('"docs/b.md" can\'t be attached');

    fireEvent.click(getCheckbox("docs/b.md"));

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(getSave()).toBeDisabled();
    expect(getDiscard()).toBeDisabled();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();

    // A later change doesn't bring it back.
    fireEvent.click(getCheckbox("docs/b.md"));

    expect(getSave()).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the error while a change is left, also after another change, until Discard removes both", async () => {
    renderTab(AGENT, { override: refuseSaves });
    await waitForRows();
    fireEvent.click(getCheckbox("docs/b.md"));
    fireEvent.click(getSave());
    await screen.findByRole("alert");

    fireEvent.click(getCheckbox("specs/c.md"));

    expect(screen.getByRole("alert")).toHaveTextContent('"docs/b.md" can\'t be attached');
    expect(getSave()).toBeEnabled();

    fireEvent.click(getDiscard());

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(getCheckbox("specs/c.md")).toBeChecked();
    expect(getCheckbox("docs/b.md")).not.toBeChecked();
    expect(getSave()).toBeDisabled();
  });

  it("shows the error of a save that fails after the user went back to the saved list", async () => {
    let failSave: () => void = () => {};
    const api = renderTab(AGENT, {
      override: (request: IApiRequest) => {
        if (request.method !== "PUT") {
          return undefined;
        }

        return new Promise<Response>((resolve) => {
          failSave = () => resolve(respondError("The database is down.", 500));
        });
      },
    });
    await waitForRows();
    fireEvent.click(getCheckbox("docs/b.md"));
    fireEvent.click(getSave());
    await waitFor(() => expect(api.countRequests("PUT", "/attachments")).toBe(1));

    fireEvent.click(getCheckbox("docs/b.md"));
    await act(async () => failSave());

    expect(await screen.findByRole("alert")).toHaveTextContent("The database is down.");
    await waitFor(() => expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument());
    expect(getCheckbox("docs/b.md")).not.toBeChecked();
    expect(getSave()).toBeDisabled();
  });

  it("leaves a change made while saving unsaved", async () => {
    let finishSave: () => void = () => {};
    const api = renderTab(AGENT, {
      override: (request: IApiRequest) => {
        if (request.method !== "PUT") {
          return undefined;
        }

        return new Promise<Response>((resolve) => {
          finishSave = () => {
            resolve(new Response(JSON.stringify(buildAttachments(["specs/c.md", "docs/a.md", "docs/b.md"]))));
          };
        });
      },
    });
    await waitForRows();
    fireEvent.click(getCheckbox("docs/b.md"));
    fireEvent.click(getSave());
    await waitFor(() => expect(api.countRequests("PUT", "/attachments")).toBe(1));

    fireEvent.click(getCheckbox("docs/b.md"));
    await act(async () => finishSave());

    expect(await screen.findByText("Documents saved")).toBeInTheDocument();
    expect(getCheckbox("docs/b.md")).not.toBeChecked();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(getSave()).toBeEnabled();
  });

  it("leaves no unsaved change after checking and unchecking, so a reloaded list shows as saved", async () => {
    const api = renderTab();
    await waitForRows();
    fireEvent.click(getCheckbox("docs/b.md"));
    fireEvent.click(getCheckbox("docs/b.md"));
    expect(getSave()).toBeDisabled();

    api.attachments = buildAttachments(["docs/a.md"]);
    fireEvent(window, new Event("visibilitychange"));

    await waitFor(() => expect(getCheckbox("specs/c.md")).not.toBeChecked());
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(getSave()).toBeDisabled();
  });

  it("keeps a saved unusable document until it is unchecked and saved, and lets the user check it again", async () => {
    renderTab(AGENT, { attachments: buildAttachments(["docs/gone.md", "docs/big.md"]) });
    await waitForRows();

    expect(getRowPaths().slice(0, 2)).toEqual(["docs/gone.md", "docs/big.md"]);
    expect(getRow("docs/gone.md")).toHaveTextContent("missing");
    expect(getRow("docs/gone.md")).toHaveTextContent("— tokens");
    expect(screen.getByRole("button", { name: "Preview docs/gone.md" })).toBeDisabled();

    fireEvent.click(getCheckbox("docs/gone.md"));
    fireEvent.click(getCheckbox("docs/big.md"));

    expect(getCheckbox("docs/gone.md")).not.toBeChecked();
    expect(getCheckbox("docs/gone.md")).toBeEnabled();
    expect(getCheckbox("docs/big.md")).toBeEnabled();

    fireEvent.click(getCheckbox("docs/gone.md"));
    expect(getCheckbox("docs/gone.md")).toBeChecked();
    fireEvent.click(getCheckbox("docs/gone.md"));
    fireEvent.click(getSave());

    await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Attach docs/gone.md" })).not.toBeInTheDocument());
    // Still in the repository, so it keeps a row, but can't be attached again.
    expect(getCheckbox("docs/big.md")).toBeDisabled();
  });

  it.each([
    ["map-reduce", "Sent once per changed file"],
    ["auto", "On large PRs, sent once per changed file"],
  ] as const)("warns above 4,000 tokens, still saves, and says how often a %s review sends them", async (strategy, note) => {
    renderTab(
      { kind: "agent", id: "a1", strategy },
      {
        overview: buildOverview([buildDocument("docs/a.md", { tokens: 4000 }), buildDocument("docs/b.md", { tokens: 1 })]),
        attachments: { agents: [buildAgentAttachments("a1", "Reviewer", ["docs/a.md"])], skills: [] },
      },
    );
    await waitForRows();

    expect(screen.getByText(note)).toBeInTheDocument();
    expect(screen.queryByText("over 4K soft cap")).not.toBeInTheDocument();

    fireEvent.click(getCheckbox("docs/b.md"));

    expect(screen.getByText("over 4K soft cap")).toBeInTheDocument();
    expect(getSave()).toBeEnabled();
  });

  it("filters by path without reordering, and clears a filter without a match", async () => {
    renderTab();
    await waitForRows();
    expect(getHandle("specs/c.md")).toBeEnabled();
    expect(getHandle("docs/shared.md")).toBeDisabled();

    fireEvent.change(getFilter(), { target: { value: "DOCS/A" } });

    expect(getRowPaths()).toEqual(["docs/a.md"]);
    expect(getHandle("docs/a.md")).toBeDisabled();

    fireEvent.change(getFilter(), { target: { value: "zzz" } });

    expect(screen.getByText("No documents match “zzz”")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));

    expect(getFilter()).toHaveValue("");
    expect(getFilter()).toHaveFocus();
    expect(getRowPaths()).toHaveLength(6);
  });

  /** jsdom lays nothing out, so each row gets a place of its own, for the keyboard sensor. */
  function mockRowPositions() {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function getRowRect(this: Element) {
      const row = this.closest("li");
      const rowIndex = row ? screen.getAllByRole("listitem").indexOf(row) : 0;

      return new DOMRect(0, rowIndex * 50, 600, 50);
    });
  }

  function pressKey(code: string) {
    fireEvent.keyDown(document.activeElement ?? document.body, { code });
  }

  async function pickUp(path: string) {
    getHandle(path).focus();
    pressKey("Space");
    await screen.findByText(new RegExp(`^(Picked up ${path}|${path} is now at)`));
  }

  /** Presses the key until the move is announced: the library starts listening a moment after the pick-up. */
  async function moveUntilAnnounced(code: string, announcement: string) {
    await waitFor(() => {
      pressKey(code);
      expect(screen.getByText(announcement)).toBeInTheDocument();
    });
  }

  it("reorders the attached documents with the keyboard", async () => {
    mockRowPositions();
    const api = renderTab();
    await waitForRows();

    await pickUp("docs/a.md");
    await moveUntilAnnounced("ArrowUp", "docs/a.md is now at position 1 of 2.");
    pressKey("Space");

    expect(await screen.findByText("Dropped docs/a.md at position 1 of 2.")).toBeInTheDocument();
    expect(getRowPaths().slice(0, 2)).toEqual(["docs/a.md", "specs/c.md"]);
    fireEvent.click(getSave());
    await waitFor(() => expect(api.countRequests("PUT", "/attachments")).toBe(1));
    expect(api.requests.find((request) => request.method === "PUT")!.body).toEqual({
      paths: ["docs/a.md", "specs/c.md"],
    });
  });

  it("doesn't move a document below the attached ones", async () => {
    mockRowPositions();
    renderTab();
    await waitForRows();

    await pickUp("specs/c.md");
    await moveUntilAnnounced("ArrowDown", "specs/c.md is now at position 2 of 2.");
    pressKey("ArrowDown");
    pressKey("Space");

    expect(await screen.findByText("Dropped specs/c.md at position 2 of 2.")).toBeInTheDocument();
    expect(getRowPaths().slice(0, 3)).toEqual(["docs/a.md", "specs/c.md", "docs/shared.md"]);
    expect(getCheckbox("docs/shared.md")).not.toBeChecked();
  });

  it("previews a document in a drawer, where Attach changes the unsaved list and Raw stays", async () => {
    const api = renderTab(AGENT, { texts: { "docs/shared.md": "shared\u200Btext", "docs/b.md": "[next](a.md)" } });
    await waitForRows();

    fireEvent.click(screen.getByRole("button", { name: "Preview docs/shared.md" }));

    const drawer = () => screen.getByRole("dialog");
    expect(await screen.findByText("shared\u200Btext")).toBeInTheDocument();
    expect(within(drawer()).getByText("Used by 3 agents")).toBeInTheDocument();
    expect(drawer()).toHaveTextContent("docs/shared.md");
    expect(drawer()).toHaveTextContent("400 tokens");

    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(drawer().textContent).toContain("shared[U+200B]text");

    fireEvent.click(screen.getByRole("button", { name: "Attach" }));

    expect(screen.getByRole("button", { name: "Attached" })).toBeInTheDocument();
    expect(getCheckbox("docs/shared.md")).toBeChecked();
    expect(api.countRequests("PUT", "/attachments")).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Preview docs/b.md" }));

    expect(await screen.findByText("[next](a.md)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Raw" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    expect(screen.getByRole("link", { name: "next" })).toHaveAttribute(
      "href",
      "https://github.com/acme/api/blob/develop/docs/a.md",
    );
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: "Preview docs/big.md" }));

    expect(screen.getByText("Too large to preview")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Attach" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Edit on GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/acme/api/edit/develop/docs/big.md",
    );
  });
});

describe("Context tab of a skill", () => {
  it("shows the skill's own documents, their total without a warning, and saves to the skill", async () => {
    const api = renderTab(SKILL, {
      overview: buildOverview([...DOCUMENTS, buildDocument("docs/huge.md", { tokens: 9000 })]),
    });
    await waitForRows();

    expect(screen.getByRole("heading", { name: "Project context" })).toBeInTheDocument();
    expect(screen.getByText("Any agent using this skill inherits these documents.")).toBeInTheDocument();
    expect(getRowPaths().slice(0, 3)).toEqual(["docs/shared.md", "docs/a.md", "docs/blank.md"]);
    expect(screen.getByText("3 of 7 attached")).toBeInTheDocument();
    // The empty one doesn't count.
    expect(screen.getByText("≈ 500 tokens")).toBeInTheDocument();
    expect(screen.queryByText(/sent once/)).not.toBeInTheDocument();

    fireEvent.click(getCheckbox("docs/huge.md"));

    expect(screen.getByText("≈ 9.5K tokens")).toBeInTheDocument();
    expect(screen.queryByText("over 4K soft cap")).not.toBeInTheDocument();
    fireEvent.click(getSave());
    await waitFor(() => expect(api.countRequests("PUT", "/repos/r1/skills/s1/attachments")).toBe(1));
  });
});

describe("Context tab — repository", () => {
  it("shows and saves the active repository only, and drops unsaved changes when it is switched", async () => {
    const other = { ...REPO, id: "r2", name: "web", full_name: "acme/web" };

    function SwitchRepository() {
      const { setRepoId, activeRepo } = useActiveRepo();

      return <button onClick={() => setRepoId(activeRepo?.id === "r1" ? "r2" : "r1")}>Switch repository</button>;
    }

    setAddress("/agents/a1");
    const api = stubProjectApi({
      repos: [REPO, other],
      overview: buildOverview(DOCUMENTS),
      attachments: buildAttachments(),
    });
    renderWithProviders(
      <ToastProvider>
        <RepoProvider>
          <SwitchRepository />
          <ContextTab isActive owner={AGENT} />
        </RepoProvider>
      </ToastProvider>,
    );
    await waitForRows();
    fireEvent.click(getCheckbox("docs/b.md"));

    fireEvent.click(screen.getByRole("button", { name: "Switch repository" }));
    await screen.findByText("Attached for acme/web");
    await waitForRows();

    expect(api.countRequests("GET", "/repos/r2/attachments")).toBe(1);
    expect(getCheckbox("docs/b.md")).not.toBeChecked();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();

    fireEvent.click(getCheckbox("docs/b.md"));
    fireEvent.click(getSave());

    await waitFor(() => expect(api.countRequests("PUT", "/repos/r2/agents/a1/attachments")).toBe(1));
    expect(api.countRequests("PUT", "/repos/r1/agents/a1/attachments")).toBe(0);
  });
});

describe("Context tab — states", () => {
  it("asks for nothing before its first visit", async () => {
    function HiddenUntilOpened() {
      const [isOpened, setIsOpened] = useState(false);
      const { activeRepo } = useActiveRepo();

      return (
        <>
          <button onClick={() => setIsOpened(true)}>Open tab of {activeRepo?.full_name}</button>
          <ContextTab isActive={isOpened} owner={AGENT} />
        </>
      );
    }

    setAddress("/agents/a1");
    const api = stubProjectApi({ overview: buildOverview(DOCUMENTS), attachments: buildAttachments() });
    renderWithProviders(
      <ToastProvider>
        <RepoProvider>
          <HiddenUntilOpened />
        </RepoProvider>
      </ToastProvider>,
    );
    // The repository is known, so a mounted tab would have asked for its documents.
    const open = await screen.findByRole("button", { name: "Open tab of acme/api" });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(api.requests.map((request) => request.path)).toEqual(["/repos"]);

    fireEvent.click(open);
    await waitForRows();

    expect(api.countRequests("GET", "/repos/r1/documents")).toBe(1);
    expect(api.countRequests("GET", "/repos/r1/attachments")).toBe(1);
  });

  it("shows placeholders, then an error with a retry that loads the rows", async () => {
    let fail = true;
    renderTab(AGENT, {
      override: (request: IApiRequest) => {
        return fail && request.path.endsWith("/attachments") ? respondError("boom") : undefined;
      },
    });

    expect(await screen.findByText("Loading documents…")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(await screen.findByText("Could not load the documents.")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    await waitForRows();
  });

  it("says that the repository isn't cloned yet", async () => {
    renderTab(AGENT, {
      overview: buildOverview([], { is_cloned: false, commit: null }),
      attachments: { agents: [buildAgentAttachments("a1", "Reviewer")], skills: [] },
    });

    expect(await screen.findByText("This repository isn't cloned yet")).toBeInTheDocument();
  });

  it("without documents, says so with the patterns and offers a re-sync", async () => {
    renderTab(AGENT, {
      overview: buildOverview([]),
      attachments: { agents: [buildAgentAttachments("a1", "Reviewer")], skills: [] },
    });

    expect(await screen.findByText(getMessage("context.list.empty.title"))).toBeInTheDocument();
    expect(screen.getByText("**/INSIGHTS.md")).toBeInTheDocument();
    expect(screen.getByText("Set in PROJECT_DOCS_PATTERN in server/.env.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-sync" })).toBeEnabled();
  });

  it("without a repository, says to add one", async () => {
    renderTab(AGENT, { repos: [] });

    expect(await screen.findByText("Add a repository first")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /add repository/i }));
    expect(router.push).toHaveBeenCalledWith("/onboarding");
    expect(screen.queryByText(REPO.full_name)).not.toBeInTheDocument();
  });
});

/** Moves the fake clock and lets the answers that are due arrive. */
async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

describe("Context tab — clone and re-sync", () => {
  const EMPTY_ATTACHMENTS = { agents: [buildAgentAttachments("a1", "Reviewer")], skills: [] };

  it("asks again every 5 seconds while not cloned, then shows the documents", async () => {
    vi.useFakeTimers();
    const api = renderTab(AGENT, {
      overview: buildOverview([], { is_cloned: false, commit: null }),
      attachments: EMPTY_ATTACHMENTS,
    });
    await advance(10);
    expect(screen.getByText("This repository isn't cloned yet")).toBeInTheDocument();

    api.overview = buildOverview(DOCUMENTS);
    await advance(5_000);
    await advance(100);

    expect(getCheckbox("docs/a.md")).toBeInTheDocument();
  });

  it("stops asking while the tab is hidden, and asks again once it is shown", async () => {
    function SwitchableTab() {
      const [isActive, setIsActive] = useState(true);

      return (
        <>
          <button onClick={() => setIsActive(!isActive)}>Switch tab</button>
          <ContextTab isActive={isActive} owner={AGENT} />
        </>
      );
    }

    vi.useFakeTimers();
    setAddress("/agents/a1");
    const api = stubProjectApi({
      overview: buildOverview([], { is_cloned: false, commit: null }),
      attachments: EMPTY_ATTACHMENTS,
    });
    renderWithProviders(
      <ToastProvider>
        <RepoProvider>
          <SwitchableTab />
        </RepoProvider>
      </ToastProvider>,
    );
    await advance(10);
    await advance(5_000);
    expect(api.countRequests("GET", "/documents")).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Switch tab" }));
    await advance(20_000);

    expect(api.countRequests("GET", "/documents")).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: "Switch tab" }));
    await advance(5_100);

    expect(api.countRequests("GET", "/documents")).toBe(3);
  });

  it("re-syncs from the empty state, and shows the new documents with the error of a failed indexing", async () => {
    const resync = { id: "job-1", state: "running", reason: null as string | null };
    const api = renderTab(AGENT, {
      overview: buildOverview([]),
      attachments: EMPTY_ATTACHMENTS,
      override: (request: IApiRequest) => {
        if (request.path.endsWith("/resync")) {
          return new Response(JSON.stringify({ status: "accepted", jobId: "job-1" }));
        }

        return request.path.endsWith("/index-state")
          ? new Response(JSON.stringify({ updatedAt: "2026-01-01T00:00:00Z", resync }))
          : undefined;
      },
    });
    await screen.findByText("No documents found");
    vi.useFakeTimers();

    fireEvent.click(screen.getByRole("button", { name: "Re-sync" }));
    await advance(10);

    expect(screen.getByRole("button", { name: /Re-syncing…/ })).toBeDisabled();

    api.overview = buildOverview(DOCUMENTS);
    resync.state = "failed";
    resync.reason = "index_build_failed";
    await advance(2_000);
    await advance(100);

    expect(getCheckbox("docs/a.md")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The re-sync failed. Try again.");
  });
});
