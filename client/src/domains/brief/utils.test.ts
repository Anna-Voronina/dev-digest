import { describe, it, expect } from "vitest";
import type { BriefGap, BriefGapReason, BriefInput } from "@devdigest/shared";
import { getMessage } from "@/test/render";
import { buildPrVersion, getBriefFileUrl, getGapEntry, listGapNames } from "./utils";

function createGap(input: BriefInput, reason: BriefGapReason, rest: Partial<BriefGap> = {}): BriefGap {
  return { input, reason, label: null, included: null, total: null, ...rest };
}

describe("getGapEntry", () => {
  // Every pair of input and reason that the server sends, with the text the user reads for the reason.
  it.each<[BriefInput, BriefGapReason, string, string]>([
    ["intent", "missing", "Intent", "not generated yet"],
    ["intent", "outdated", "Intent", "outdated"],
    ["blast", "missing", "Blast Radius map", "not available"],
    ["blast", "incomplete", "Blast Radius map", "incomplete"],
    ["description", "missing", "Description", "empty"],
    ["description", "shortened", "Description", "shortened"],
    ["description", "left_out", "Description", "left out"],
    ["issue", "missing", "Linked issue {label}", "couldn't be loaded"],
    ["issue", "shortened", "Linked issue {label}", "shortened"],
    ["issue", "left_out", "Linked issue {label}", "left out"],
    ["files", "missing", "Changed files", "none saved"],
    ["files", "shortened", "Changed files", "{included} of {total} files"],
    ["line_ranges", "incomplete", "Line ranges", "{included} of {total} files, GitHub sent no diff for the rest"],
    ["line_ranges", "shortened", "Line ranges", "shortened, {included} of {total} files"],
    ["line_ranges", "left_out", "Line ranges", "left out"],
    ["callers", "shortened", "Caller files", "shortened, {included} of {total} files"],
    ["callers", "left_out", "Caller files", "left out"],
    ["document", "missing", "Attached documents", "not found"],
    ["document", "too_large", "Attached documents", "too large"],
    ["document", "empty", "Attached documents", "empty"],
    ["document", "shortened", "Attached documents", "shortened"],
    ["document", "left_out", "Attached documents", "left out"],
  ])("has a name and a reason for %s / %s", (input, reason, name, reasonText) => {
    const entry = getGapEntry(createGap(input, reason, { label: "docs/a.md", included: 3, total: 9 }));

    expect(getMessage(`brief.${entry.nameKey}`)).toBe(name);
    expect(getMessage(`brief.${entry.reasonKey}`)).toBe(reasonText);
    expect(entry.values).toEqual({ label: "docs/a.md", included: 3, total: 9 });
  });

  it("says that the documents couldn't be read when there is no path, and has a text for an unknown pair", () => {
    const unreadable = getGapEntry(createGap("document", "missing"));
    const unknown = getGapEntry(createGap("intent", "too_large"));

    expect(unreadable).toMatchObject({ nameKey: "gaps.entry.documents", reasonKey: "gaps.document.unreadable" });
    expect(getMessage(`brief.${unreadable.reasonKey}`)).toBe("couldn't be read");
    expect(unknown.reasonKey).toBe("gaps.other");
  });
});

describe("listGapNames", () => {
  it("names every input once in a fixed order, and counts the documents", () => {
    const names = listGapNames([
      createGap("document", "empty", { label: "docs/b.md" }),
      createGap("callers", "left_out"),
      createGap("line_ranges", "left_out"),
      createGap("files", "shortened"),
      createGap("document", "missing", { label: "docs/a.md" }),
      createGap("issue", "missing", { label: "#1" }),
      createGap("description", "missing"),
      createGap("blast", "missing"),
      createGap("intent", "missing"),
    ]);

    expect(names.map((name) => name.key)).toEqual([
      "gaps.name.intent",
      "gaps.name.blast",
      "gaps.name.description",
      "gaps.name.issue",
      "gaps.name.files",
      "gaps.name.lineRanges",
      "gaps.name.callers",
      "gaps.name.documents",
    ]);
    expect(names.at(-1)!.values).toEqual({ count: 2 });
  });

  it("has the count 0 for documents that couldn't be read at all", () => {
    expect(listGapNames([createGap("document", "missing")])).toEqual([
      { key: "gaps.name.documents", values: { count: 0 } },
    ]);
  });
});

describe("getBriefFileUrl", () => {
  const BRIEF = { map_files: ["src/map file.ts"], indexed_sha: "indexed1", head_sha: "head1" };

  it.each<[string, string, number | null, string]>([
    ["a map file of a Review focus item", "src/map file.ts", 12, "indexed1/src/map%20file.ts#L12"],
    ["a map file of a risk, without a line", "src/map file.ts", null, "indexed1/src/map%20file.ts"],
    ["another file of a Review focus item", "src/gone.ts", 7, "head1/src/gone.ts#L7"],
    ["another file of a risk", "src/gone.ts", null, "head1/src/gone.ts"],
  ])("links %s", (_case, path, line, expected) => {
    expect(getBriefFileUrl(BRIEF, "acme/api", path, line)).toBe(`https://github.com/acme/api/blob/${expected}`);
  });

  it("gives no link without the commit or the repository", () => {
    expect(getBriefFileUrl({ ...BRIEF, indexed_sha: null }, "acme/api", "src/map file.ts", 1)).toBeNull();
    expect(getBriefFileUrl({ ...BRIEF, head_sha: "" }, "acme/api", "src/gone.ts", 1)).toBeNull();
    expect(getBriefFileUrl(BRIEF, null, "src/gone.ts", 1)).toBeNull();
  });
});

describe("buildPrVersion", () => {
  it("changes with the title, description or newest commit, and not between no and an empty description", () => {
    const pr = { title: "T", body: null, head_sha: "a" };

    expect(buildPrVersion({ ...pr, body: "" })).toBe(buildPrVersion(pr));
    for (const change of [{ title: "U" }, { body: "B" }, { head_sha: "b" }]) {
      expect(buildPrVersion({ ...pr, ...change })).not.toBe(buildPrVersion(pr));
    }
  });
});
