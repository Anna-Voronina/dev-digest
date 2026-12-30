import { useState } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { Agent } from "@devdigest/shared";
import { AgentCard } from "./AgentCard";
import { AgentCount } from "@/test/agent-count";
import { buildDocument, buildOverview, respondJson, stubProjectApi } from "@/test/project-context";
import { RepoProvider } from "@/lib/repo-context";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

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

describe("AgentCard (smoke)", () => {
  it("renders the agent name, model chip and skill count", () => {
    renderWithProviders(<AgentCard ag={AGENT} skillCount={3} />);
    expect(screen.getByText("Security Reviewer")).toBeInTheDocument();
    expect(screen.getByText("gpt-4.1")).toBeInTheDocument();
    expect(screen.getByText("3 skills")).toBeInTheDocument();
  });

  it("uses the singular for one skill", () => {
    renderWithProviders(<AgentCard ag={AGENT} skillCount={1} />);

    expect(screen.getByText("1 skill")).toBeInTheDocument();
  });

  it("falls back to a translated placeholder when description is empty", () => {
    renderWithProviders(<AgentCard ag={{ ...AGENT, description: "" }} />);
    expect(screen.getByText("No description")).toBeInTheDocument();
  });
});

describe("AgentCard — deleting", () => {
  /** The card can leave the list before the delete is answered. */
  function RemovableCard() {
    const [isShown, setIsShown] = useState(true);

    return (
      <>
        <button onClick={() => setIsShown(false)}>Leave the list</button>
        {isShown && <AgentCard ag={AGENT} />}
        <AgentCount />
      </>
    );
  }

  it.each([
    ["while the card stays", false],
    ["when the card is gone before the answer", true],
  ])('loads "Used by N agents" again %s', async (_name, isCardGone) => {
    let answerDelete: () => void = () => {};
    const api = stubProjectApi({
      overview: buildOverview([buildDocument("docs/a.md", { agent_count: 2 })]),
      override: (request) => {
        if (request.method !== "DELETE") {
          return undefined;
        }

        return new Promise<Response>((resolve) => {
          answerDelete = () => resolve(respondJson({ ok: true }));
        });
      },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithProviders(
      <RepoProvider>
        <RemovableCard />
      </RepoProvider>,
    );
    await screen.findByText("Used by 2");

    fireEvent.click(screen.getByRole("button", { name: "Delete agent" }));
    await waitFor(() => expect(api.countRequests("DELETE", "/agents/ag1")).toBe(1));

    if (isCardGone) {
      fireEvent.click(screen.getByRole("button", { name: "Leave the list" }));
    }

    api.overview = buildOverview([buildDocument("docs/a.md", { agent_count: 1 })]);
    await act(async () => answerDelete());

    expect(await screen.findByText("Used by 1")).toBeInTheDocument();
  });
});
