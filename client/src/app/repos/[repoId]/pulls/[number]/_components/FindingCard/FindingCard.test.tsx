import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, fireEvent, cleanup } from "@testing-library/react";
import { getMessage, renderWithProviders } from "@/test/render";
import type { FindingRecord } from "@devdigest/shared";
import { FindingCard } from "./FindingCard";

afterEach(cleanup);

const FINDING: FindingRecord = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 11,
  end_line: 11,
  rationale: "A **live** Stripe key is committed in source.",
  suggestion: "Move the key to an environment variable.",
  confidence: 0.95,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: null,
  dismissed_at: null,
};

describe("FindingCard (smoke, both themes)", () => {
  (["dark", "light"] as const).forEach((theme) => {
    it(`renders severity + file:line + rationale in ${theme}`, () => {
      renderWithProviders(
        <div data-theme={theme}>
          <FindingCard f={FINDING} defaultExpanded onAction={() => {}} />
        </div>,
      );
      expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
      expect(screen.getByText("src/config.ts:11")).toBeInTheDocument();
      // category label is shown alongside the severity badge
      expect(screen.getByText("security")).toBeInTheDocument();
    });
  });

  it("fires accept/dismiss actions", () => {
    const onAction = vi.fn();
    renderWithProviders(<FindingCard f={FINDING} defaultExpanded onAction={onAction} />);
    fireEvent.click(screen.getByText("Accept"));
    expect(onAction).toHaveBeenCalledWith("accept");
    fireEvent.click(screen.getByText("Dismiss"));
    expect(onAction).toHaveBeenCalledWith("dismiss");
  });

  it.each([
    ["out_of_scope", 1],
    ["in_scope", 0],
    ["unclear", 0],
    [null, 0],
    [undefined, 0],
  ] as const)("shows the Out of scope tag for the label %s %d time(s)", (scope, expected) => {
    renderWithProviders(<FindingCard f={{ ...FINDING, scope }} onAction={() => {}} />);

    expect(screen.queryAllByText(getMessage("prReview.finding.outOfScope"))).toHaveLength(expected);
  });

  it("shows where the links in the rationale and in the suggestion lead", () => {
    const finding: FindingRecord = {
      ...FINDING,
      rationale: "See [the docs](https://example.com/why).",
      suggestion: "Follow [this guide](https://example.com/how).",
    };
    renderWithProviders(<FindingCard f={finding} defaultExpanded onAction={() => {}} />);

    expect(screen.getByText("(https://example.com/why)")).toBeInTheDocument();
    expect(screen.getByText("(https://example.com/how)")).toBeInTheDocument();
  });
});
