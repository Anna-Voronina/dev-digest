import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { useState } from "react";
import { screen, cleanup, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { Agent, AgentSkill, Skill } from "@devdigest/shared";
import { ToastProvider } from "../../../../../lib/toast";
import { buildAgentAttachments, buildDocument, buildOverview, stubProjectApi } from "@/test/project-context";
import { RepoProvider } from "@/lib/repo-context";

// Mock the agent hooks the Config tab uses, so it renders without the network.
vi.mock("../../../../../lib/hooks/agents", () => ({
  useUpdateAgent: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false, data: undefined }),
  useProviderModels: () => ({ data: [{ id: "gpt-4.1", provider: "openai" }] }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/agents/ag1",
}));

import { AgentEditor } from "./AgentEditor";

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "Flags secrets and injection",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
};

function buildSkill(id: string, name: string): Skill {
  return { id, name, description: `${name} description`, type: "security", source: "manual", body: "# body", enabled: true, version: 1, injection_check: { status: "clean", findings: [] } };
}

const SECRETS = buildSkill("11111111-1111-4111-8111-111111111111", "hardcoded-secrets");
const INJECTION = buildSkill("22222222-2222-4222-8222-222222222222", "sql-injection");

const SAVED: AgentSkill[] = [
  { order: 0, enabled: true, skill: SECRETS },
  { order: 1, enabled: true, skill: INJECTION },
];

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/agents/ag1/skills")) {
      return new Response(JSON.stringify(SAVED), { status: 200 });
    }

    if (url.endsWith("/skills")) {
      return new Response(JSON.stringify([SECRETS, INJECTION].map((skill) => {
        return { ...skill, agent_count: 1 };
      })), { status: 200 });
    }

    return new Response("{}", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

/** The editor with its tab in local state, as the page keeps it in ?tab=. */
function AgentEditorWithTabs({ initialTab }: { initialTab: string }) {
  const [tab, setTab] = useState(initialTab);

  return <AgentEditor agent={AGENT} tab={tab} onTab={setTab} />;
}

function renderEditor(initialTab: string) {
  return renderWithProviders(
    <ToastProvider>
      <AgentEditorWithTabs initialTab={initialTab} />
    </ToastProvider>,
  );
}

describe("A2 Agent Editor", () => {
  it("renders the Config tab fields", () => {
    renderEditor("config");

    expect(screen.getByText("Config")).toBeInTheDocument();
    expect(screen.getByText("Configuration")).toBeInTheDocument();
    expect(screen.getByText("Save agent")).toBeInTheDocument();
  });

  it("keeps unsaved skill changes when switching to Config and back", async () => {
    renderEditor("skills");
    await screen.findByText("hardcoded-secrets");

    fireEvent.click(screen.getByRole("switch", { name: "Use hardcoded-secrets in this agent" }));

    expect(screen.getByRole("button", { name: /Save skills/ })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Config" }));

    expect(screen.getByText("Configuration")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Save skills/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Skills" }));

    expect(screen.getByRole("switch", { name: "Use hardcoded-secrets in this agent" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(screen.getByRole("switch", { name: "Use sql-injection in this agent" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("button", { name: /Save skills/ })).toBeEnabled();
    expect(screen.getByText("Configuration")).not.toBeVisible();
  });
});

/** The editor of one of two agents, with a switch to the other one, as the list beside it does. */
function AgentEditorWithAgents() {
  const [agentId, setAgentId] = useState("ag1");
  const [tab, setTab] = useState("context");

  return (
    <>
      <button onClick={() => setAgentId(agentId === "ag1" ? "ag2" : "ag1")}>Other agent</button>
      <AgentEditor agent={{ ...AGENT, id: agentId }} tab={tab} onTab={setTab} />
    </>
  );
}

describe("Agent Editor — Context tab", () => {
  function getDocumentCheckbox() {
    return screen.findByRole("checkbox", { name: "Attach docs/a.md" });
  }

  it("keeps unsaved documents over another tab, and drops them for another agent", async () => {
    const api = stubProjectApi({
      overview: buildOverview([buildDocument("docs/a.md")]),
      attachments: {
        agents: [buildAgentAttachments("ag1", "One"), buildAgentAttachments("ag2", "Two")],
        skills: [],
      },
      override: (request) => {
        return request.path.endsWith("/skills") ? new Response("[]") : undefined;
      },
    });
    renderWithProviders(
      <ToastProvider>
        <RepoProvider>
          <AgentEditorWithAgents />
        </RepoProvider>
      </ToastProvider>,
    );

    fireEvent.click(await getDocumentCheckbox());
    fireEvent.click(screen.getByRole("button", { name: "Config" }));

    expect(screen.queryByRole("checkbox", { name: "Attach docs/a.md" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Context" }));

    expect(await getDocumentCheckbox()).toBeChecked();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Other agent" }));
    fireEvent.click(screen.getByRole("button", { name: "Other agent" }));

    expect(await getDocumentCheckbox()).not.toBeChecked();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    expect(api.countRequests("PUT", "/attachments")).toBe(0);
  });

  it("says at the Repo intelligence switch that documents are still sent", () => {
    renderEditor("config");

    expect(screen.getByText(/Documents from the Context tab are still sent\./)).toBeInTheDocument();
  });
});
