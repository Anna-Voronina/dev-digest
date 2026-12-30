import { describe, it, expect } from "vitest";
import {
  buildAgentAttachments,
  buildDocument,
  buildSkillAttachments,
} from "@/test/project-context";
import {
  applyAttachmentChanges,
  countReviewTokens,
  countTokens,
  filterDocuments,
  listAgentPaths,
  listDocumentRows,
  listSkillGroups,
  listSkillsWithDocument,
  resolveDocumentLink,
  splitByInvisibleCharacters,
  splitSearchPattern,
} from "./utils";

const DOCUMENTS = [
  buildDocument("docs/a.md", { tokens: 1 }),
  buildDocument("docs/b.md", { tokens: 10 }),
  buildDocument("docs/big.md", { tokens: 30_000, problem: "too_large" }),
  buildDocument("docs/blank.md", { tokens: 1_000, problem: "empty" }),
  buildDocument("specs/c.md", { tokens: 100 }),
];

const SKILLS = [
  buildSkillAttachments("s1", "one", ["docs/b.md", "docs/a.md"]),
  buildSkillAttachments("s2", "two", ["docs/a.md", "specs/c.md"]),
  buildSkillAttachments("s3", "inactive", ["docs/a.md"]),
  buildSkillAttachments("s4", "nothing"),
];

describe("token totals", () => {
  it("counts each document of a review once, without unusable and missing ones", () => {
    const agent = buildAgentAttachments("a1", "agent", ["docs/a.md", "docs/big.md", "docs/gone.md"], ["s2", "s1"]);

    expect(listAgentPaths(agent, SKILLS)).toEqual([
      "docs/a.md",
      "docs/big.md",
      "docs/gone.md",
      "specs/c.md",
      "docs/b.md",
    ]);
    expect(countReviewTokens(["docs/a.md", "docs/big.md"], listSkillGroups(agent, SKILLS), DOCUMENTS)).toBe(111);
    expect(countTokens(["docs/a.md", "docs/a.md", "docs/blank.md", "docs/gone.md"], DOCUMENTS)).toBe(1);
  });

  it("names the active skills of an agent that have a document, in the agent's skill order", () => {
    const agent = buildAgentAttachments("a1", "agent", [], ["s2", "s1", "s4"]);

    expect(listSkillsWithDocument(agent, SKILLS, "docs/a.md").map((skill) => skill.name)).toEqual(["two", "one"]);
  });

  it("gives a newly attached document the last place and takes a detached one out", () => {
    const attachments = {
      agents: [buildAgentAttachments("a1", "agent", ["docs/b.md"]), buildAgentAttachments("a2", "other", ["docs/a.md", "docs/b.md"])],
      skills: [buildSkillAttachments("s1", "one", ["docs/b.md"])],
    };

    const after = applyAttachmentChanges(attachments, { path: "docs/a.md", type: "docs" }, ["a1"], []);

    expect(after.agents[0]!.documents.map((document) => document.path)).toEqual(["docs/b.md", "docs/a.md"]);
    expect(after.agents[1]!.documents.map((document) => document.path)).toEqual(["docs/b.md"]);
    expect(after.skills[0]!.documents.map((document) => document.path)).toEqual(["docs/b.md"]);
  });
});

describe("listDocumentRows", () => {
  function summarize(rows: ReturnType<typeof listDocumentRows>): string[] {
    return rows.map((row) => `${row.isAttached ? "x" : "-"} ${row.path}`);
  }

  it("lists the attached ones in their order, then the skills' documents, then the rest, each once", () => {
    const saved = [{ path: "specs/c.md", type: "specs" as const }];
    const skillDocuments = [
      { path: "docs/blank.md", type: "docs" as const },
      { path: "specs/c.md", type: "specs" as const },
      { path: "docs/blank.md", type: "docs" as const },
      { path: "docs/gone.md", type: "insights" as const },
    ];

    const rows = listDocumentRows(["specs/c.md", "docs/b.md"], DOCUMENTS, saved, skillDocuments);

    expect(summarize(rows)).toEqual([
      "x specs/c.md",
      "x docs/b.md",
      "- docs/blank.md",
      "- docs/gone.md",
      "- docs/a.md",
      "- docs/big.md",
    ]);
    expect(rows[3]).toMatchObject({ problem: "missing", type: "insights", tokens: null });
  });

  it("keeps a row for an unchecked saved document, a missing one at its place by path, ignoring case", () => {
    const saved = [
      { path: "docs/b.md", type: "docs" as const },
      { path: "docs/B-gone.md", type: "docs" as const },
    ];

    const rows = listDocumentRows([], DOCUMENTS, saved);

    expect(rows.map((row) => row.path)).toEqual([
      "docs/a.md",
      "docs/B-gone.md",
      "docs/b.md",
      "docs/big.md",
      "docs/blank.md",
      "specs/c.md",
    ]);
    expect(rows[1]).toMatchObject({ isSaved: true, isAttached: false, problem: "missing" });
  });
});

describe("search and pattern", () => {
  it("matches the path in any letter case", () => {
    expect(filterDocuments(DOCUMENTS, "SPECS/c").map((document) => document.path)).toEqual(["specs/c.md"]);
    expect(filterDocuments(DOCUMENTS, "")).toEqual(DOCUMENTS);
  });

  it("splits the search pattern into its globs", () => {
    expect(splitSearchPattern("  a/**/*.md   !b/** ")).toEqual(["a/**/*.md", "!b/**"]);
  });
});

describe("resolveDocumentLink", () => {
  function resolve(href: string): string {
    return resolveDocumentLink({ repoFullName: "acme/api", branch: "release/v2", path: "docs/my guides/a.md", href });
  }

  const ROOT = "https://github.com/acme/api/blob/release/v2";

  it.each([
    ["b.md", `${ROOT}/docs/my%20guides/b.md`],
    ["../api.md", `${ROOT}/docs/api.md`],
    ["../../../../above.md", `${ROOT}/above.md`],
    ["/specs/c.md", `${ROOT}/specs/c.md`],
    ["#setup", `${ROOT}/docs/my%20guides/a.md#setup`],
    ["b%20c.md", `${ROOT}/docs/my%20guides/b%20c.md`],
  ])("opens %s on GitHub, on the default branch", (href, expected) => {
    expect(resolve(href)).toBe(expected);
  });

  it.each(["https://example.com/a", "mailto:a@example.com", "//example.com/a", "javascript:alert(1)"])(
    "leaves %s as it is",
    (href) => {
      expect(resolve(href)).toBe(href);
    },
  );

  it("does not turn a backslash address into a GitHub one", () => {
    expect(resolve("\\\\example.com/a")).toBe("\\\\example.com/a");
  });
});

describe("splitByInvisibleCharacters", () => {
  function showRaw(text: string): string {
    return splitByInvisibleCharacters(text)
      .map((part) => part.value)
      .join("");
  }

  it("replaces each invisible character with its code, and a run of one character with a count", () => {
    expect(showRaw("a\u200Bb")).toBe("a[U+200B]b");
    expect(showRaw(`a${"\u200B".repeat(12)}b`)).toBe("a[U+200B × 12]b");
    expect(showRaw("\u202Ex\u00AD\u0007")).toBe("[U+202E]x[U+00AD][U+0007]");
    expect(showRaw("\u200B\u200B\u2060\u{E0041}")).toBe("[U+200B × 2][U+2060][U+E0041]");
    expect(splitByInvisibleCharacters("a\u200Bb")).toEqual([
      { isMark: false, value: "a" },
      { isMark: true, value: "[U+200B]" },
      { isMark: false, value: "b" },
    ]);
  });

  it.each([
    ["spaces, non-breaking spaces, tabs and line breaks", "a b\u00A0c\u202Fd\te\r\nf"],
    ["accents and other scripts", "café für naïve 漢字 한글"],
    ["a heart with U+FE0F", "\u2764\uFE0F"],
    ["a pictograph with U+FE0E", "\u2764\uFE0E"],
    ["a skin tone with U+FE0F", "\u261D\u{1F3FD}\uFE0F"],
    ["keycaps", "1\uFE0F\u20E3 #\uFE0F\u20E3 *\uFE0F\u20E3"],
    ["a family", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"],
    ["a sequence that starts with a selector", "\u{1F3F3}\uFE0F\u200D\u{1F308}"],
    [
      "the three flags",
      "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}",
    ],
    ["a non-joiner in Persian", "می\u200Cخواهم"],
    ["a non-joiner after an Arabic vowel sign", "بِ\u200Cب"],
    ["a joiner after a Devanagari virama", "क्\u200Dष"],
  ])("shows no mark for %s", (_name, text) => {
    expect(splitByInvisibleCharacters(text)).toEqual([{ isMark: false, value: text }]);
  });

  it.each([
    ["U+FE0F after a digit", "1\uFE0F", "1[U+FE0F]"],
    ["U+FE0F after a letter", "a\uFE0F", "a[U+FE0F]"],
    ["U+FE0F after a Han character", "漢\uFE0F", "漢[U+FE0F]"],
    ["U+FE00 after an emoji", "\u2764\uFE00", "\u2764[U+FE00]"],
    ["U+FE0D after an emoji", "\u2764\uFE0D", "\u2764[U+FE0D]"],
    ["U+E0100 after an emoji", "\u2764\u{E0100}", "\u2764[U+E0100]"],
    ["U+180B after an emoji", "\u2764\u180B", "\u2764[U+180B]"],
    ["a joiner between Latin letters", "a\u200Db", "a[U+200D]b"],
    ["a non-joiner between accented letters", "e\u0301\u200Ce\u0301", "e\u0301[U+200C]e\u0301"],
    ["a joiner between Han letters", "漢\u200D字", "漢[U+200D]字"],
    ["tag characters outside a flag", "\u{1F3F4}\u{E0061}", "\u{1F3F4}[U+E0061]"],
  ])("marks %s", (_name, text, expected) => {
    expect(showRaw(text)).toBe(expected);
  });
});
