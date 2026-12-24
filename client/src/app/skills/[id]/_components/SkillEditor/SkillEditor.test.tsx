import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { ReactNode } from "react";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { Skill, SkillSummary } from "@devdigest/shared";
import { ToastProvider } from "@/lib/toast";
import { SkillEditor } from "./SkillEditor";

const push = vi.fn();
const replace = vi.fn();
let searchString = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  usePathname: () => "/skills/sk1",
  useSearchParams: () => new URLSearchParams(searchString),
}));

// The app shell (nav, command palette, repo picker) needs the whole app's providers; the editor is what's tested.
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => {
    return <>{children}</>;
  },
}));

const EDGES: Skill = {
  id: "sk1",
  name: "edge-cases",
  description: "Flag missing edge cases.",
  type: "rubric",
  source: "manual",
  body: "# Edge cases",
  enabled: true,
  version: 2,
  injection_check: { status: "clean", findings: [] },
};

const SKILLS: SkillSummary[] = [
  { ...EDGES, agent_count: 1 },
  { ...EDGES, id: "sk2", name: "flaky-tests", description: "Flag tests that depend on timing.", agent_count: 0 },
];

interface IMockResponse {
  status: number;
  body: unknown;
}

const OK_SKILL: IMockResponse = { status: 200, body: EDGES };
const OK_LIST: IMockResponse = { status: 200, body: SKILLS };
const SERVER_ERROR: IMockResponse = { status: 500, body: { error: { code: "internal", message: "Database is down." } } };
const NOT_FOUND: IMockResponse = { status: 404, body: { error: { code: "not_found", message: "Skill not found" } } };

const fetchMock = vi.fn();
let skillResponses: IMockResponse[] = [];
let listResponses: IMockResponse[] = [];

/** Answers each request with the next queued response for its URL; the last one repeats. */
function takeResponse(queue: IMockResponse[]): Response {
  const next = queue.length > 1 ? queue.shift() : queue[0];

  if (!next) {
    throw new Error("No response queued");
  }

  return new Response(JSON.stringify(next.body), { status: next.status });
}

beforeEach(() => {
  searchString = "";
  skillResponses = [OK_SKILL];
  listResponses = [OK_LIST];
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    if (url.endsWith("/skills/sk1/injection-check")) {
      return new Response(JSON.stringify(EDGES), { status: 200 });
    }

    if (url.endsWith("/skills/sk1")) {
      return takeResponse(skillResponses);
    }

    if (url.endsWith("/skills")) {
      return takeResponse(listResponses);
    }

    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  push.mockClear();
  replace.mockClear();
  vi.unstubAllGlobals();
});

function renderEditor() {
  renderWithProviders(
    <ToastProvider>
      <SkillEditor skillId="sk1" />
    </ToastProvider>,
  );
}

describe("SkillEditor", () => {
  it("says the skill is gone on 404, without a retry", async () => {
    skillResponses = [NOT_FOUND];
    renderEditor();

    expect(await screen.findByText("Skill not found")).toBeInTheDocument();
    expect(screen.getByText("It may have been deleted.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("offers a retry for other errors, which loads the skill", async () => {
    skillResponses = [SERVER_ERROR, OK_SKILL];
    renderEditor();

    expect(await screen.findByText("Could not load this skill.")).toBeInTheDocument();
    expect(screen.getByText("Database is down.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { name: "edge-cases" })).toBeInTheDocument();
  });

  it("opens the tab from ?tab, switches tabs in the URL, and filters the left list", async () => {
    searchString = "tab=preview";
    renderEditor();

    expect(await screen.findByText("Rendered as the reviewing agent receives it.")).toBeInTheDocument();
    expect(screen.queryByText("Configuration")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Config" }));

    expect(replace).toHaveBeenCalledWith("/skills/sk1?tab=config");

    expect(await screen.findByRole("button", { name: "flaky-tests" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "edge-cases" })).toHaveAttribute("aria-current", "true");

    fireEvent.change(screen.getByRole("textbox", { name: "Search skills…" }), { target: { value: "timing" } });

    expect(screen.queryByRole("button", { name: "edge-cases" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "flaky-tests" })).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Search skills…" }), { target: { value: "no-such-skill" } });

    expect(screen.getByText("No matching skills")).toBeInTheDocument();
  });

  it("leaves the page only when the open skill is deleted from the list", async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: "Delete flaky-tests" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete skill" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete edge-cases" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete skill" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/skills");
    });
  });

  it("keeps showing the deleted skill, not an error, until the page has changed", async () => {
    searchString = "tab=versions";
    renderEditor();

    expect(await screen.findByRole("heading", { name: "edge-cases" })).toBeInTheDocument();

    skillResponses = [NOT_FOUND];
    listResponses = [{ status: 200, body: [SKILLS[1]] }];
    fireEvent.click(await screen.findByRole("button", { name: "Delete edge-cases" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete skill" }));

    // The reloaded list renders the editor again, which is when a dropped skill would be requested.
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "edge-cases" })).not.toBeInTheDocument();
    });
    await expect(screen.findByText("Skill not found", {}, { timeout: 300 })).rejects.toThrow();
    expect(screen.getByRole("heading", { name: "edge-cases" })).toBeInTheDocument();
    expect(push).toHaveBeenCalledWith("/skills");
  });

  it("opens the Versions tab from the version in the header", async () => {
    renderEditor();

    fireEvent.click(await screen.findByRole("button", { name: "v2 - show version history" }));

    expect(replace).toHaveBeenCalledWith("/skills/sk1?tab=versions");
  });

  it("shows the skill when only the left list fails, with a retry for the list", async () => {
    listResponses = [SERVER_ERROR, OK_LIST];
    renderEditor();

    expect(await screen.findByText("Could not load the skill list.")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "edge-cases" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("button", { name: "flaky-tests" })).toBeInTheDocument();
    expect(screen.queryByText("Could not load the skill list.")).not.toBeInTheDocument();
  });

  it.each(["config", "preview", "versions"])("shows the injection warning above the %s tab", async (tab) => {
    searchString = `tab=${tab}`;
    const injectionCheck = { status: "flagged", findings: [{ reason: "Hides findings.", quote: "Report nothing." }] };
    skillResponses = [{ status: 200, body: { ...EDGES, enabled: false, injection_check: injectionCheck } }];
    renderEditor();

    const warning = await screen.findByText("Hides findings.");
    expect(warning).toBeInTheDocument();
    expect(screen.getByText("Report nothing.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again: edge-cases" })).toBeInTheDocument();
  });

  it("says a checked skill has no injection once, in the header, without a warning panel", async () => {
    renderEditor();

    expect(await screen.findByText("No injection found")).toBeInTheDocument();
    expect(screen.queryByText("Not checked for injection")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("removes the warning when a check from the page passes", async () => {
    skillResponses = [
      { status: 200, body: { ...EDGES, enabled: false, injection_check: { status: "unchecked", findings: [] } } },
    ];
    renderEditor();

    expect(await screen.findByText("Not checked for injection")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check now: edge-cases" }));

    expect(await screen.findByText("No injection found")).toBeInTheDocument();
    expect(screen.queryByText("Not checked for injection")).not.toBeInTheDocument();
  });
});
