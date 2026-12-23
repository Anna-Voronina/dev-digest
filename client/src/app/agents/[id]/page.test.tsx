import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import type { ReactNode } from "react";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { Agent } from "@devdigest/shared";
import AgentEditorPage from "./page";

const push = vi.fn();

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "ag1" }),
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// The app shell and the editor need the whole app's providers; the page around them is what's tested.
vi.mock("../../../components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => {
    return <>{children}</>;
  },
}));
vi.mock("./_components/AgentEditor", () => ({
  AgentEditor: () => {
    return null;
  },
}));

function buildAgent(id: string, name: string): Agent {
  return {
    id,
    name,
    description: "",
    provider: "openai",
    model: "gpt-4.1",
    system_prompt: "Review.",
    output_schema: null,
    strategy: "single-pass",
    ci_fail_on: "critical",
    repo_intel: true,
    enabled: true,
    version: 1,
  };
}

const fetchMock = vi.fn();
let agents: Agent[] = [];

beforeEach(() => {
  agents = [buildAgent("ag1", "Security Reviewer"), buildAgent("ag2", "General Reviewer")];
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      agents = agents.filter((agent) => {
        return !url.endsWith(agent.id);
      });

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }

    if (url.endsWith("/agents")) {
      return new Response(JSON.stringify(agents), { status: 200 });
    }

    const agent = agents.find((candidate) => {
      return url.endsWith(`/agents/${candidate.id}`);
    });

    if (!agent) {
      return new Response(JSON.stringify({ error: { code: "not_found", message: "Agent not found" } }), { status: 404 });
    }

    return new Response(JSON.stringify(agent), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("confirm", () => {
    return true;
  });
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  push.mockClear();
  vi.unstubAllGlobals();
});

/** Deletes the agent whose card is at `index` and waits until the card is gone. */
async function deleteAgentAt(index: number) {
  await screen.findByRole("heading", { name: "Security Reviewer" });

  const deleteButtons = await screen.findAllByRole("button", { name: "Delete agent" });
  fireEvent.click(deleteButtons[index]!);

  await waitFor(() => {
    expect(screen.getAllByRole("button", { name: "Delete agent" })).toHaveLength(1);
  });
}

describe("AgentEditorPage", () => {
  it("goes back to the list after the open agent is deleted, without showing an error first", async () => {
    renderWithProviders(<AgentEditorPage />);
    await deleteAgentAt(0);

    await expect(screen.findByText("Couldn’t load this agent", {}, { timeout: 300 })).rejects.toThrow();
    expect(screen.getByRole("heading", { name: "Security Reviewer" })).toBeInTheDocument();
    expect(push).toHaveBeenCalledWith("/agents");
  });

  it("stays on the page when another agent is deleted", async () => {
    renderWithProviders(<AgentEditorPage />);
    await deleteAgentAt(1);

    expect(screen.getByRole("heading", { name: "Security Reviewer" })).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
