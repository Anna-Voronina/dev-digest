import { useState } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { Skill } from "@devdigest/shared";
import { useSkill } from "@/domains/skills/queries";
import { ToastProvider } from "@/lib/toast";
import { ConfigTab } from "./ConfigTab";
import { AgentCount } from "@/test/agent-count";
import { buildDocument, buildOverview, respondJson, stubProjectApi } from "@/test/project-context";
import { RepoProvider } from "@/lib/repo-context";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => "/skills/sk1",
}));

const SKILL: Skill = {
  id: "sk1",
  name: "uncovered-branches",
  description: "Flag new branches that no test covers.",
  type: "rubric",
  source: "manual",
  body: "# Uncovered branches",
  enabled: true,
  version: 3,
  injection_check: { status: "clean", findings: [] },
};

const fetchMock = vi.fn();

afterEach(() => {
  cleanup();
  push.mockClear();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function renderTab(skill: Skill = SKILL) {
  return renderWithProviders(
    <ToastProvider>
      <ConfigTab skill={skill} />
    </ToastProvider>,
  );
}

function getSaveButton() {
  return screen.getByRole("button", { name: /Save skill/ });
}

/** The tab as the skill page shows it: the skill comes from the cache, and the tab can be left. */
function ConfigTabOnPage() {
  const { data: skill } = useSkill("sk1");
  const [isOpen, setIsOpen] = useState(true);

  const handleSwitchTab = () => {
    setIsOpen(!isOpen);
  };

  return (
    <>
      <button onClick={handleSwitchTab}>Switch tab</button>
      {isOpen && skill && <ConfigTab skill={skill} />}
    </>
  );
}

/** Opens the page and starts a save that waits for `answerSave`. */
async function startSlowSave(description: string) {
  const answers: ((response: Response) => void)[] = [];
  let savedSkill = SKILL;

  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      return new Promise<Response>((resolve) => {
        answers.push(resolve);
      });
    }

    return new Response(JSON.stringify(savedSkill), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWithProviders(
    <ToastProvider>
      <ConfigTabOnPage />
    </ToastProvider>,
  );

  fireEvent.change(await screen.findByLabelText("Description"), { target: { value: description } });
  fireEvent.click(getSaveButton());
  await waitFor(() => {
    expect(answers).toHaveLength(1);
  });

  return (status: number, body: unknown, currentSkill: Skill) => {
    savedSkill = currentSkill;
    answers[0]!(new Response(JSON.stringify(body), { status }));
  };
}

describe("Skill ConfigTab", () => {
  it("shows the directive hint under the description", () => {
    renderTab();

    expect(
      screen.getByText("Write it as a directive — what the reviewer must do, e.g. “Flag new branches that no test covers.”"),
    ).toBeInTheDocument();
    expect(screen.getByText("Sent to the model with the name and description. Text only — never executed.")).toBeInTheDocument();
    expect(screen.getByText(/Saving a changed body creates/)).toHaveTextContent("Saving a changed body creates v4");
    expect(screen.getByText("v4", { selector: "b" })).toBeInTheDocument();
  });

  it("keeps Save disabled until a field changes, and Cancel resets it", () => {
    renderTab();

    expect(getSaveButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "branch-coverage" } });

    expect(getSaveButton()).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByLabelText("Name")).toHaveValue("uncovered-branches");
    expect(getSaveButton()).toBeDisabled();
  });

  it("disables Save and shows an error when a required field is cleared", () => {
    renderTab();

    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "  " } });

    expect(getSaveButton()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a description.");
  });

  it("sends only the changed fields", async () => {
    fetchMock.mockImplementation(async () => {
      return new Response(JSON.stringify({ ...SKILL, body: "# New", version: 4 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderTab();

    fireEvent.change(screen.getByDisplayValue("# Uncovered branches"), { target: { value: "# New" } });
    fireEvent.click(getSaveButton());

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    expect(url).toMatch(/\/skills\/sk1$/);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({ body: "# New" });
  });

  it("asks what changed only while the body is edited, and saves the note with it", async () => {
    fetchMock.mockImplementation(async () => {
      return new Response(JSON.stringify({ ...SKILL, body: "# New", version: 4 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderTab();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "branch-coverage" } });

    expect(screen.queryByLabelText("What changed")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.change(screen.getByDisplayValue("# Uncovered branches"), { target: { value: "# New" } });
    fireEvent.change(screen.getByLabelText("What changed"), { target: { value: " Shorter " } });
    fireEvent.click(getSaveButton());

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    expect(JSON.parse(String(init.body))).toEqual({ body: "# New", version_note: "Shorter" });
  });

  it("locks the Enabled switch until the skill passes the injection check", () => {
    renderTab({ ...SKILL, enabled: false, injection_check: { status: "unchecked", findings: [] } });

    expect(screen.getByRole("switch", { name: "Enabled" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Check again/ })).not.toBeInTheDocument();
  });

  it("lets a clean skill be switched and checked again", () => {
    renderTab();

    expect(screen.getByRole("switch", { name: "Enabled" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Check again: uncovered-branches" })).toBeEnabled();
  });

  it("locks the fields while the text is saved, also after leaving the tab, then shows the saved text", async () => {
    const newDescription = "Flag branches without tests.";
    const answerSave = await startSlowSave(newDescription);

    expect(screen.getByLabelText("Description")).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Switch tab" }));
    fireEvent.click(screen.getByRole("button", { name: "Switch tab" }));

    expect(screen.getByLabelText("Description")).toBeDisabled();

    const savedSkill = { ...SKILL, description: newDescription };
    answerSave(200, savedSkill, savedSkill);

    await waitFor(() => {
      expect(screen.getByLabelText("Description")).toBeEnabled();
    });
    expect(screen.getByLabelText("Description")).toHaveValue(newDescription);
    expect(getSaveButton()).toBeDisabled();
  });

  it("loads the current status after a conflict and keeps the unsaved text", async () => {
    const answerSave = await startSlowSave("My edit.");
    const flaggedSkill: Skill = { ...SKILL, enabled: false, injection_check: { status: "flagged", findings: [] } };
    answerSave(409, { error: { code: "skill_changed", message: "This skill was changed." } }, flaggedSkill);

    await waitFor(() => {
      expect(screen.getByRole("switch", { name: "Enabled" })).toBeDisabled();
    });
    expect(screen.getByLabelText("Description")).toHaveValue("My edit.");
    expect(getSaveButton()).toBeEnabled();
  });
});

describe("Skill ConfigTab — Used by N agents", () => {
  it("is loaded again after the skill is switched", async () => {
    const api = stubProjectApi({
      overview: buildOverview([buildDocument("docs/a.md", { agent_count: 2 })]),
      override: (request) => {
        return request.path === "/skills/sk1" ? respondJson({ ...SKILL, enabled: false }) : undefined;
      },
    });
    renderWithProviders(
      <ToastProvider>
        <RepoProvider>
          <ConfigTab skill={SKILL} />
          <AgentCount />
        </RepoProvider>
      </ToastProvider>,
    );
    await screen.findByText("Used by 2");
    api.overview = buildOverview([buildDocument("docs/a.md", { agent_count: 1 })]);

    fireEvent.click(screen.getByRole("switch"));

    expect(await screen.findByText("Used by 1")).toBeInTheDocument();
  });
});
