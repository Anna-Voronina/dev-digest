import { describe, it, expect, afterEach, vi } from "vitest";
import type { ReactNode } from "react";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { SkillSummary } from "@devdigest/shared";
import { ToastProvider } from "@/lib/toast";
import { SkillsListView } from "./SkillsListView";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
}));

// The app shell (nav, command palette, repo picker) needs the whole app's providers; the list is what's tested.
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => {
    return <>{children}</>;
  },
}));

function buildSkill(id: string, name: string, description: string): SkillSummary {
  return { id, name, description, type: "rubric", source: "manual", body: "# body", enabled: true, version: 1, injection_check: { status: "clean", findings: [] }, agent_count: 0 };
}

const SKILLS: SkillSummary[] = [
  buildSkill("sk1", "edge-cases", "Flag missing edge cases."),
  buildSkill("sk2", "flaky-tests", "Flag tests that depend on timing."),
];

const fetchMock = vi.fn();

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  push.mockClear();
  vi.unstubAllGlobals();
});

function respondWithSkills(...responses: (SkillSummary[] | "error")[]) {
  responses.forEach((response) => {
    fetchMock.mockImplementationOnce(async () => {
      if (response === "error") {
        return new Response(JSON.stringify({ error: { code: "internal", message: "Boom" } }), { status: 500 });
      }

      return new Response(JSON.stringify(response), { status: 200 });
    });
  });
  vi.stubGlobal("fetch", fetchMock);
}

function getSearchBox() {
  return screen.getByRole("textbox", { name: "Search skills…" });
}

describe("SkillsListView", () => {
  it("moves the focus to the next card after a delete, and to the search box after the last one", async () => {
    let skills = SKILLS;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        skills = skills.filter((skill) => {
          return !url.endsWith(skill.id);
        });

        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      return new Response(JSON.stringify(skills), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(
      <ToastProvider>
        <SkillsListView />
      </ToastProvider>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Delete edge-cases" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete skill" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "flaky-tests" })).toHaveFocus();
    });

    fireEvent.click(screen.getByRole("button", { name: "Delete flaky-tests" }));
    // Not user-event: move the focus into the dialog, where a click would put it.
    screen.getByRole("button", { name: "Delete skill" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Delete skill" }));

    await waitFor(() => {
      expect(getSearchBox()).toHaveFocus();
    });
  });

  it("filters the cards by the search text, says when nothing matches, and opens a skill", async () => {
    respondWithSkills(SKILLS);
    renderWithProviders(<SkillsListView />);

    expect(await screen.findByRole("button", { name: "edge-cases" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "flaky-tests" })).toBeInTheDocument();

    fireEvent.change(getSearchBox(), { target: { value: "TIMING" } });

    expect(screen.queryByRole("button", { name: "edge-cases" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "flaky-tests" })).toBeInTheDocument();

    fireEvent.change(getSearchBox(), { target: { value: "no-such-skill" } });

    expect(screen.getByText("No matching skills")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "flaky-tests" })).not.toBeInTheDocument();

    fireEvent.change(getSearchBox(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "flaky-tests" }));

    expect(push).toHaveBeenCalledWith("/skills/sk2?tab=config");
  });

  it("offers to create the first skill when there are none", async () => {
    respondWithSkills([]);
    renderWithProviders(<SkillsListView />);

    expect(await screen.findByText("No skills yet")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create skill" }));

    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getByRole("textbox", { name: "Name" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Create skill" })).toBeInTheDocument();
  });

  it("shows a load error with a retry that loads the list", async () => {
    respondWithSkills("error", SKILLS);
    renderWithProviders(<SkillsListView />);

    expect(await screen.findByText("Could not load skills.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("button", { name: "edge-cases" })).toBeInTheDocument();
    expect(screen.queryByText("Could not load skills.")).not.toBeInTheDocument();
  });
});
