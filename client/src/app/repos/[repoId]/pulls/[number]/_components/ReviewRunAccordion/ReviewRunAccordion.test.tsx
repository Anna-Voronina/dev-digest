import { describe, it, expect, afterEach } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import type { FindingRecord, ReviewRecord } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { ReviewRunAccordion } from "./ReviewRunAccordion";

afterEach(cleanup);

function createFinding(id: string, severity: FindingRecord["severity"]): FindingRecord {
  return {
    id,
    review_id: "review-1",
    severity,
    category: "bug",
    title: id,
    file: "src/a.ts",
    start_line: 1,
    end_line: 1,
    rationale: "why",
    confidence: 0.9,
    accepted_at: null,
    dismissed_at: null,
  };
}

function createReview(findings: FindingRecord[]): ReviewRecord {
  return {
    id: "review-1",
    pr_id: "pr-1",
    agent_id: "a1",
    agent_name: "Security",
    run_id: null,
    kind: "review",
    verdict: null,
    summary: null,
    score: null,
    model: null,
    created_at: "2026-01-01T00:00:00Z",
    is_latest_round: true,
    findings,
  };
}

describe("ReviewRunAccordion — the counts in its header (AC-6)", () => {
  it.each<[string, FindingRecord["severity"][], RegExp]>([
    ["one finding and one blocker", ["CRITICAL"], /1 finding · 1 blocker(?!s)/],
    ["several of both", ["CRITICAL", "CRITICAL", "WARNING"], /3 findings · 2 blockers/],
    ["no blockers", ["WARNING"], /1 finding(?!s)(?!.*blocker)/],
  ])("shows %s", (_case, severities, expected) => {
    renderWithProviders(
      <ReviewRunAccordion
        review={createReview(severities.map((severity, index) => createFinding(`f${index}`, severity)))}
        prId="pr-1"
        repoFullName="acme/api"
        headSha="abc"
      />,
    );

    expect(screen.getByRole("button", { name: /Security/ })).toHaveTextContent(expected);
  });
});
