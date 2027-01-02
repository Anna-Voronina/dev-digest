import { describe, it, expect } from "vitest";
import type { FindingRecord, PrFile, ReviewRecord, SmartDiffGroup, SmartDiffRole } from "@devdigest/shared";
import {
  countBlockers,
  findNewestReview,
  getDiffFindings,
  getPathsWithActiveFindings,
  groupFilesByRole,
  hasCompletedReview,
  isActiveFinding,
} from "./utils";

function createFile(path: string): PrFile {
  return { path, additions: 1, deletions: 0 };
}

function createGroup(role: SmartDiffRole, paths: string[]): SmartDiffGroup {
  return {
    role,
    files: paths.map((path) => {
      return { path, additions: 1, deletions: 0, finding_lines: [] };
    }),
  };
}

function createFinding(id: string, overrides: Partial<FindingRecord> = {}): FindingRecord {
  return {
    id,
    review_id: "review-1",
    severity: "WARNING",
    category: "bug",
    title: id,
    file: "src/a.ts",
    start_line: 1,
    end_line: 1,
    rationale: "why",
    confidence: 0.9,
    accepted_at: null,
    dismissed_at: null,
    ...overrides,
  };
}

function createReview(isLatestRound: boolean, findings: FindingRecord[]): ReviewRecord {
  return {
    id: "review-1",
    pr_id: "pr-1",
    agent_id: "agent-1",
    run_id: null,
    kind: "review",
    verdict: null,
    summary: null,
    score: null,
    model: null,
    created_at: "2026-12-01T00:00:00Z",
    is_latest_round: isLatestRound,
    findings,
  };
}

function listIds(findings: FindingRecord[]): string[] {
  return findings.map((finding) => {
    return finding.id;
  });
}

describe("groupFilesByRole", () => {
  it("keeps the response's group order and the PR's file order, and sends a file without a role to core", () => {
    const files = [createFile("src/z.ts"), createFile("new.ts"), createFile("a.test.ts"), createFile("src/a.ts")];
    // The response sorts by path and doesn't know `new.ts`.
    const groups = [
      createGroup("core", ["src/a.ts", "src/z.ts"]),
      createGroup("tests", ["a.test.ts"]),
      createGroup("docs", []),
    ];

    const grouped = groupFilesByRole(files, groups).map((group) => {
      return [
        group.role,
        group.files.map((file) => {
          return file.path;
        }),
      ];
    });

    expect(grouped).toEqual([
      ["core", ["src/z.ts", "new.ts", "src/a.ts"]],
      ["tests", ["a.test.ts"]],
      ["docs", []],
    ]);
  });
});

describe("getDiffFindings", () => {
  it("returns the latest round's findings of files in the PR, most severe first, dismissed ones included", () => {
    const reviews = [
      createReview(true, [
        createFinding("suggestion", { severity: "SUGGESTION" }),
        createFinding("removed-file", { severity: "CRITICAL", file: "src/removed.ts" }),
      ]),
      createReview(true, [
        createFinding("warning-dismissed", { dismissed_at: "2026-12-02T00:00:00Z" }),
        createFinding("critical", { severity: "CRITICAL" }),
      ]),
      createReview(false, [createFinding("older-round", { severity: "CRITICAL" })]),
    ];

    const findings = getDiffFindings(reviews, [createFile("src/a.ts")]);

    expect(listIds(findings)).toEqual(["critical", "warning-dismissed", "suggestion"]);
  });
});

describe("which findings still count", () => {
  const accepted = createFinding("accepted", { accepted_at: "2026-12-02T00:00:00Z", file: "src/accepted.ts" });
  const dismissed = createFinding("dismissed", { dismissed_at: "2026-12-02T00:00:00Z", file: "src/dismissed.ts" });
  const open = createFinding("open", { file: "src/open.ts" });

  it("counts open and accepted findings, not dismissed ones", () => {
    expect([open, accepted, dismissed].map(isActiveFinding)).toEqual([true, true, false]);
    expect([...getPathsWithActiveFindings([open, accepted, dismissed, open])]).toEqual([
      "src/open.ts",
      "src/accepted.ts",
    ]);
  });

  it("has a completed review only with a review of the latest round, also one without findings", () => {
    expect(hasCompletedReview([])).toBe(false);
    expect(hasCompletedReview([createReview(false, [open])])).toBe(false);
    expect(hasCompletedReview([createReview(false, []), createReview(true, [])])).toBe(true);
  });
});

describe("findNewestReview and countBlockers", () => {
  it("takes the first review of any agent and skips summaries; the API returns the newest first", () => {
    const summary: ReviewRecord = { ...createReview(true, []), id: "summary", kind: "summary" };
    const newest: ReviewRecord = { ...createReview(true, []), id: "newest", agent_id: "other-agent" };
    const older: ReviewRecord = { ...createReview(true, []), id: "older" };

    expect(findNewestReview([summary, newest, older])).toBe(newest);
    expect(findNewestReview([summary])).toBeNull();
    expect(findNewestReview([])).toBeNull();
  });

  it("counts critical findings that weren't dismissed as blockers", () => {
    const findings = [
      createFinding("open", { severity: "CRITICAL" }),
      createFinding("accepted", { severity: "CRITICAL", accepted_at: "2026-12-02T00:00:00Z" }),
      createFinding("dismissed", { severity: "CRITICAL", dismissed_at: "2026-12-02T00:00:00Z" }),
      createFinding("warning"),
    ];

    expect(countBlockers(findings)).toBe(2);
  });
});
