import { describe, it, expect, afterEach, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { ConventionCandidate, ConventionStatus } from "@devdigest/shared";
import { useConventions } from "@/domains/conventions/queries";
import { ConventionTabsList } from "./ConventionTabsList";

function buildConvention(id: string): ConventionCandidate {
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
  };
}

const fetchMock = vi.fn();

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function respondJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** Reads the list from the API, as the page does, and keeps the tab in state. */
function TabsListHarness() {
  const { data } = useConventions("r1");
  const [tab, setTab] = useState<ConventionStatus>("pending");

  const handleTabChange = (nextTab: string) => {
    setTab(nextTab as ConventionStatus);
  };

  return (
    <ConventionTabsList
      repoId="r1"
      conventions={data?.candidates ?? []}
      tab={tab}
      onTabChange={handleTabChange}
      isLocked={false}
    />
  );
}

/**
 * Answers GET with the three conventions; each PUT waits until the test answers it,
 * through the returned function, with the decided convention.
 */
function stubApi() {
  const conventions = ["a", "b", "c"].map(buildConvention);
  const pendingSaves = new Map<string, (response: Response) => void>();

  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const conventionId = url.split("/").at(-1) ?? "";

      return new Promise<Response>((resolve) => {
        pendingSaves.set(conventionId, resolve);
      });
    }

    return respondJson({ candidates: conventions, last_scan: null });
  });
  vi.stubGlobal("fetch", fetchMock);

  const answerSave = async (conventionId: string, status: ConventionStatus, httpStatus = 200) => {
    await waitFor(() => {
      expect(pendingSaves.has(conventionId)).toBe(true);
    });

    const body =
      httpStatus === 200
        ? { ...buildConvention(conventionId), status }
        : { error: { code: "internal", message: "Database unavailable" } };

    pendingSaves.get(conventionId)?.(respondJson(body, httpStatus));
  };

  return { answerSave };
}

function getDecisionButton(rule: string, name: "Accept" | "Reject"): HTMLElement {
  return within(screen.getByRole("article", { name: rule })).getByRole("button", { name });
}

/** A click focuses the button in a browser; fireEvent doesn't, so focus it first. */
function clickWithFocus(element: HTMLElement) {
  element.focus();
  fireEvent.click(element);
}

describe("ConventionTabsList", () => {
  it("announces nothing and keeps the card when a decision fails to save", async () => {
    const { answerSave } = stubApi();
    renderWithProviders(<TabsListHarness />);
    await screen.findByRole("article", { name: "Rule a" });

    const acceptA = getDecisionButton("Rule a", "Accept");
    clickWithFocus(acceptA);
    await answerSave("a", "accepted", 500);

    await waitFor(() => {
      expect(acceptA).not.toHaveAttribute("aria-disabled");
    });
    expect(screen.getByRole("article", { name: "Rule a" })).toBeInTheDocument();
    expect(screen.queryByText(/^Moved/)).not.toBeInTheDocument();
    expect(acceptA).toHaveFocus();
  });

  it("announces every move and keeps the focus on a card when two decisions save in parallel", async () => {
    const { answerSave } = stubApi();
    renderWithProviders(<TabsListHarness />);
    await screen.findByRole("article", { name: "Rule a" });

    clickWithFocus(getDecisionButton("Rule b", "Accept"));
    clickWithFocus(getDecisionButton("Rule a", "Reject"));

    await answerSave("a", "rejected");
    expect(await screen.findByText("Moved “Rule a” to Rejected")).toBeInTheDocument();
    expect(getDecisionButton("Rule b", "Accept")).toHaveFocus();

    await answerSave("b", "accepted");
    expect(await screen.findByText("Moved “Rule b” to Accepted")).toBeInTheDocument();
    expect(screen.getByText("Moved “Rule a” to Rejected")).toBeInTheDocument();
    // Not atomic, so a screen reader reads only the new message.
    expect(screen.getByRole("status")).toHaveAttribute("aria-atomic", "false");
    expect(getDecisionButton("Rule c", "Accept")).toHaveFocus();
  });

  it("doesn't move the focus when the user switched tabs before the decision was saved", async () => {
    const { answerSave } = stubApi();
    renderWithProviders(<TabsListHarness />);
    await screen.findByRole("article", { name: "Rule a" });

    clickWithFocus(getDecisionButton("Rule a", "Accept"));
    // Safari doesn't focus a clicked button, so the tabs are clicked without focus: it's on the page body.
    fireEvent.click(screen.getByRole("button", { name: "Rejected 0" }));
    expect(document.activeElement).toBe(document.body);
    await answerSave("a", "accepted");

    expect(await screen.findByText("Moved “Rule a” to Accepted")).toBeInTheDocument();
    expect(screen.getByText("Nothing rejected.")).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);

    // Coming back to the tab it was decided in doesn't move the focus either.
    fireEvent.click(screen.getByRole("button", { name: "Pending 2" }));
    await screen.findByRole("article", { name: "Rule b" });
    expect(document.activeElement).toBe(document.body);
  });
});
