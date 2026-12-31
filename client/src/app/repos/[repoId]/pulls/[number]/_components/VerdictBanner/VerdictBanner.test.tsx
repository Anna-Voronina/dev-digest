import { describe, it, expect, afterEach } from "vitest";
import { screen, cleanup } from "@testing-library/react";
import { getMessage, renderWithProviders } from "@/test/render";
import { VerdictBanner } from "./VerdictBanner";

afterEach(cleanup);

describe("VerdictBanner (smoke)", () => {
  it("shows verdict label + score + finding/blocker counts", () => {
    renderWithProviders(
      <VerdictBanner
        verdict="request_changes"
        summary="Hardcoded secret introduced."
        score={42}
        findingsCount={1}
        blockers={1}
        agentName="Security Reviewer"
      />,
    );
    expect(screen.getByText("Request changes")).toBeInTheDocument();
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("1 finding · 1 blocker")).toBeInTheDocument();
  });

  it("uses the plural, and names no blockers when there are none", () => {
    renderWithProviders(<VerdictBanner verdict="comment" summary={null} score={null} findingsCount={3} blockers={2} />);
    renderWithProviders(<VerdictBanner verdict="approve" summary={null} score={null} findingsCount={2} blockers={0} />);

    expect(screen.getByText("3 findings · 2 blockers")).toBeInTheDocument();
    expect(screen.getByText("2 findings")).toBeInTheDocument();
  });

  it("leaves out a missing verdict or score", () => {
    renderWithProviders(<VerdictBanner verdict={null} summary="Only a summary" score={null} findingsCount={1} blockers={0} />);

    expect(screen.getByText("Only a summary")).toBeInTheDocument();
    expect(screen.getByText("1 finding")).toBeInTheDocument();
    expect(screen.queryByText(/approve|request changes|comment/i)).not.toBeInTheDocument();
    expect(screen.queryByText(getMessage("prReview.verdict.prScore"))).not.toBeInTheDocument();
  });

  it("shows the producing run's cost + tokens when a run is given", () => {
    renderWithProviders(
      <VerdictBanner
        verdict="comment"
        summary={null}
        score={70}
        findingsCount={0}
        blockers={0}
        run={{ costUsd: 0.014, tokensIn: 8234, tokensOut: 1290 }}
      />,
    );
    expect(screen.getByText("RUN COST")).toBeInTheDocument();
    expect(screen.getByTestId("run-cost-badge").textContent).toBe("$0.014 • 8.2K→1.3K");
  });

  it("omits the cost row when no run is linked", () => {
    renderWithProviders(
      <VerdictBanner verdict="approve" summary={null} score={95} findingsCount={0} blockers={0} />,
    );
    expect(screen.queryByTestId("run-cost-badge")).not.toBeInTheDocument();
  });
});
