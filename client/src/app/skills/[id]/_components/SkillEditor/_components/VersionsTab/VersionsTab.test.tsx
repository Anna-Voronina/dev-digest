import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { Skill, SkillVersionSummary } from "@devdigest/shared";
import { ToastProvider } from "@/lib/toast";
import { VersionsTab } from "./VersionsTab";

const SKILL: Skill = {
  id: "sk1",
  name: "edge-cases",
  description: "Flag missing edge cases.",
  type: "rubric",
  source: "manual",
  body: "# Edge cases\n\n- Check empty input.",
  enabled: true,
  version: 4,
  injection_check: { status: "clean", findings: [] },
};

function createVersion(version: number, extra: Partial<SkillVersionSummary> = {}): SkillVersionSummary {
  return {
    version,
    note: null,
    line_changes: null,
    created_at: `2026-05-0${version}T10:00:00.000Z`,
    is_current: false,
    matches_current: false,
    ...extra,
  };
}

const VERSIONS: SkillVersionSummary[] = [
  createVersion(4, { note: "Back to the short list", is_current: true, matches_current: true }),
  createVersion(3, { line_changes: { additions: 3, deletions: 1 } }),
  createVersion(2, { matches_current: true }),
  createVersion(1),
];

const NEWLINE_ONLY = createVersion(3, { line_changes: { additions: 0, deletions: 0 } });

const fetchMock = vi.fn();
let hasListError = false;
let hasVersionError = false;
let hasRestoreError = false;
let selectedBody = "";

const SERVER_ERROR = { error: { code: "internal", message: "Down" } };

function createResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  hasListError = false;
  hasVersionError = false;
  hasRestoreError = false;
  selectedBody = "# Edge cases\n\n- Check null.";
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/versions/1/restore")) {
      return hasRestoreError ? createResponse(SERVER_ERROR, 500) : createResponse({ ...SKILL, version: 5 });
    }

    if (url.endsWith("/versions/1")) {
      return hasVersionError
        ? createResponse(SERVER_ERROR, 500)
        : createResponse({ version: 1, body: selectedBody });
    }

    if (url.endsWith("/versions/4")) {
      return createResponse({ version: 4, body: SKILL.body });
    }

    if (url.endsWith("/versions")) {
      return hasListError
        ? createResponse(SERVER_ERROR, 500)
        : createResponse(VERSIONS);
    }

    return createResponse({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function renderTab(skill: Skill = SKILL) {
  renderWithProviders(
    <ToastProvider>
      <VersionsTab skill={skill} />
    </ToastProvider>,
  );
}

function getRestoreCalls() {
  return fetchMock.mock.calls.filter(([url]) => {
    return String(url).endsWith("/restore");
  });
}

describe("Skill VersionsTab", () => {
  it("lists the versions with notes, and marks the current one", async () => {
    renderTab();

    expect(await screen.findByText("4 versions")).toBeInTheDocument();

    const rows = screen.getAllByRole("listitem");

    expect(rows[0]).toHaveTextContent("Back to the short list");
    expect(rows[0]).toHaveTextContent("Current");
    expect(rows[0]).toHaveTextContent(/May 4, 2026, 10:00\sAM/);
    expect(within(rows[0]!).queryByRole("button")).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("+3 −1 lines");
    expect(rows[2]).toHaveTextContent("No note");
    expect(rows[3]).toHaveTextContent("Initial version");
  });

  it("can't restore a version whose text is already the current one", async () => {
    renderTab();

    expect(await screen.findByRole("button", { name: "Restore v2" })).toBeDisabled();
    expect(screen.getByText(/same text as current/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore v3" })).toBeEnabled();
  });

  it("restores a version from its row and says which version it became", async () => {
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Restore v1" }));

    expect(await screen.findByText("Restored v1 as v5")).toBeInTheDocument();
    expect(getRestoreCalls()).toHaveLength(1);
    expect(getRestoreCalls()[0]![1]).toMatchObject({ method: "POST" });
  });

  it("shows what restoring would change, and restores from the diff", async () => {
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Diff v1" }));

    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByText("v1 compared with current v4")).toBeInTheDocument();
    expect(await within(dialog).findByText("- Check null.")).toBeInTheDocument();
    expect(within(dialog).getByText("- Check empty input.")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Restore v1" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(getRestoreCalls()).toHaveLength(1);
  });

  it("says when only the line break at the end changed, and still lets you restore it", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/versions/3")) {
        return createResponse({ version: 3, body: `${SKILL.body}\n` });
      }

      if (url.endsWith("/versions/4")) {
        return createResponse({ version: 4, body: SKILL.body });
      }

      return createResponse([VERSIONS[0], NEWLINE_ONLY]);
    });
    renderTab();

    expect(await screen.findByText("Line break at the end")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Diff v3" }));

    const dialog = screen.getByRole("dialog");

    expect(await within(dialog).findByText("Only the line break at the end is different.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Restore v3" })).toBeEnabled();
  });

  it("compares with the version the list calls current, also when the loaded skill is older", async () => {
    renderTab({ ...SKILL, version: 3, body: "Outdated text" });

    fireEvent.click(await screen.findByRole("button", { name: "Diff v1" }));

    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByText("v1 compared with current v4")).toBeInTheDocument();
    expect(await within(dialog).findByText("- Check empty input.")).toBeInTheDocument();
    expect(within(dialog).queryByText("Outdated text")).not.toBeInTheDocument();
  });

  it("opens a long diff expanded, and gives up on one that is too long", async () => {
    const createLines = (count: number) => {
      return Array.from({ length: count }, (_value, index) => {
        return `line ${index}`;
      }).join("\n");
    };
    selectedBody = createLines(250);
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Diff v1" }));

    expect(await screen.findByText("line 249")).toBeInTheDocument();

    cleanup();
    selectedBody = createLines(2_500);
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Diff v1" }));

    expect(await screen.findByText(/differ too much to compare/)).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Restore v1" })).toBeEnabled();
  });

  it("offers a retry in the dialog when a version can't be loaded", async () => {
    hasVersionError = true;
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Diff v1" }));

    const dialog = screen.getByRole("dialog");

    expect(await within(dialog).findByText("Could not load this version.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Restore v1" })).toBeDisabled();

    hasVersionError = false;
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry" }));

    expect(await within(dialog).findByText("- Check null.")).toBeInTheDocument();
  });

  it("keeps the dialog open when restoring fails, so it can be tried again", async () => {
    hasRestoreError = true;
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Diff v1" }));

    const dialog = screen.getByRole("dialog");
    await within(dialog).findByText("- Check null.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore v1" }));

    await waitFor(() => {
      expect(getRestoreCalls()).toHaveLength(1);
    });
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Restore v1" })).toBeEnabled();
    });
    expect(screen.queryByText(/^Restored v1/)).not.toBeInTheDocument();
  });

  it("offers a retry when the history can't be loaded", async () => {
    hasListError = true;
    renderTab();

    expect(await screen.findByText("Could not load the version history.")).toBeInTheDocument();

    hasListError = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("4 versions")).toBeInTheDocument();
  });
});
