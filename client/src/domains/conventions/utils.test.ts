import { describe, it, expect } from "vitest";
import type { ConventionCandidate } from "@devdigest/shared";
import {
  buildConventionSkillBody,
  countConventionsByStatus,
  filterConventionsByStatus,
  formatEvidenceLocation,
  getEvidenceFiles,
  getNextStatus,
  getSnippetPreview,
  normalizeRule,
  replaceConvention,
} from "./utils";

function buildConvention(overrides: Partial<ConventionCandidate> = {}): ConventionCandidate {
  return {
    id: "c1",
    rule: "Use async/await",
    category: "async",
    evidence_path: "src/users.ts",
    evidence_snippet: "await save();",
    evidence_start_line: 3,
    evidence_end_line: 5,
    evidence_commit_sha: null,
    confidence: 0.5,
    status: "accepted",
    ...overrides,
  };
}

describe("getSnippetPreview", () => {
  it("shows a short snippet whole and cuts a long one to the first lines", () => {
    const lines = Array.from({ length: 13 }, (_, index) => {
      return `line ${index + 1}`;
    });

    expect(getSnippetPreview(lines.slice(0, 10).join("\n"))).toEqual({
      previewText: lines.slice(0, 10).join("\n"),
      totalLines: 10,
      isTruncated: false,
    });
    expect(getSnippetPreview(lines.join("\n"))).toEqual({
      previewText: lines.slice(0, 10).join("\n"),
      totalLines: 13,
      isTruncated: true,
    });
  });
});

describe("filterConventionsByStatus and countConventionsByStatus", () => {
  it("split conventions into the status tabs", () => {
    const conventions = [
      buildConvention({ id: "a", status: "pending" }),
      buildConvention({ id: "b", status: "accepted" }),
      buildConvention({ id: "c", status: "pending" }),
    ];

    expect(
      filterConventionsByStatus(conventions, "pending").map((convention) => {
        return convention.id;
      }),
    ).toEqual(["a", "c"]);
    expect(filterConventionsByStatus(conventions, "rejected")).toEqual([]);
    expect(countConventionsByStatus(conventions)).toEqual({ pending: 2, accepted: 1, rejected: 0 });
  });
});

describe("buildConventionSkillBody", () => {
  it("lists accepted conventions with their evidence, one section per category", () => {
    const body = buildConventionSkillBody([
      buildConvention(),
      buildConvention({ id: "c2", rule: "Return typed errors", category: "Error handling" }),
      buildConvention({ id: "c3", rule: "Avoid\nthen chains", category: "Async ", evidence_end_line: 3 }),
    ]);

    expect(body).toBe(
      [
        "# repo-conventions",
        "House conventions detected in this repo. Flag changes that violate any rule below and cite the offending `file:line`.",
        "## async",
        "Use async/await",
        "Detected in `src/users.ts:3-5`:",
        "```\nawait save();\n```",
        "Avoid then chains",
        "Detected in `src/users.ts:3`:",
        "```\nawait save();\n```",
        "## error handling",
        "Return typed errors",
        "Detected in `src/users.ts:3-5`:",
        "```\nawait save();\n```",
      ].join("\n\n"),
    );
  });

  it("never includes pending or rejected conventions", () => {
    const body = buildConventionSkillBody([
      buildConvention(),
      buildConvention({ id: "c2", rule: "Pending rule", category: "pending topic", status: "pending" }),
      buildConvention({ id: "c3", rule: "Rejected rule", category: "rejected topic", status: "rejected" }),
    ]);

    expect(body).toContain("Use async/await");
    expect(body).not.toMatch(/pending|rejected/i);
  });

  it("fences code that contains backticks with a longer fence", () => {
    const body = buildConventionSkillBody([buildConvention({ evidence_snippet: "/**\n * ````ts\n */" })]);

    expect(body).toContain("`````\n/**\n * ````ts\n */\n`````");
  });

  it("uses a general section when the category is empty", () => {
    expect(buildConventionSkillBody([buildConvention({ category: " " })])).toContain("## general");
  });
});

describe("getNextStatus", () => {
  it("sets the clicked decision, and takes back the active one", () => {
    expect(getNextStatus("pending", "accepted")).toBe("accepted");
    expect(getNextStatus("accepted", "rejected")).toBe("rejected");
    expect(getNextStatus("accepted", "accepted")).toBe("pending");
    expect(getNextStatus("rejected", "rejected")).toBe("pending");
  });
});

describe("other convention utils", () => {
  it("formats a line range, or one line", () => {
    expect(formatEvidenceLocation(buildConvention())).toBe("src/users.ts:3-5");
    expect(formatEvidenceLocation(buildConvention({ evidence_end_line: 3 }))).toBe("src/users.ts:3");
  });

  it("turns a rule into one trimmed line", () => {
    expect(normalizeRule("  Use\n  async/await ")).toBe("Use async/await");
  });

  it("lists each evidence file once, at most 100", () => {
    const manyConventions = Array.from({ length: 120 }, (_item, index) => {
      return buildConvention({ id: `c${index}`, evidence_path: `src/${index}.ts` });
    });

    expect(getEvidenceFiles([buildConvention(), buildConvention({ id: "c2" })])).toEqual(["src/users.ts"]);
    expect(getEvidenceFiles(manyConventions)).toHaveLength(100);
  });

  it("replaces one convention and keeps the order and the last scan", () => {
    const lastScan = { sample_count: 12, scanned_at: "2026-12-21T10:00:00.000Z" };
    const first = buildConvention();
    const second = buildConvention({ id: "c2" });
    const updated = buildConvention({ rule: "Edited" });

    expect(replaceConvention({ candidates: [first, second], last_scan: lastScan }, updated)).toEqual({
      candidates: [updated, second],
      last_scan: lastScan,
    });
  });
});
