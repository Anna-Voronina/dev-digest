import { describe, it, expect } from "vitest";
import type { Skill } from "@devdigest/shared";
import {
  buildSkillBodyDiff,
  canEnableSkill,
  encodeBase64,
  estimateTokens,
  filterSkills,
  getChangedSkillFields,
  getSkillFormErrorKeys,
  hasImportableExtension,
  isImportableUrl,
  isUntrustedSource,
  hasTextChange,
} from "./utils";

const SKILL: Skill = {
  id: "sk1",
  name: "edge-cases",
  description: "Flag missing edge cases.",
  type: "rubric",
  source: "manual",
  body: "# Edge cases",
  enabled: true,
  version: 1,
  injection_check: { status: "clean", findings: [] },
};

describe("skills utils", () => {
  it("estimates tokens as characters / 4, rounded up like the server", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("a".repeat(400))).toBe(100);
    expect(estimateTokens("a".repeat(1017))).toBe(255);
    expect(estimateTokens("a".repeat(1))).toBe(1);
  });

  it("filters by name, description and type", () => {
    const skills = [SKILL, { ...SKILL, id: "sk2", name: "flaky-tests", description: "Flag flaky tests.", type: "custom" as const }];

    expect(filterSkills(skills, "")).toHaveLength(2);
    expect(filterSkills(skills, "FLAKY").map((skill) => skill.id)).toEqual(["sk2"]);
    expect(filterSkills(skills, "rubric").map((skill) => skill.id)).toEqual(["sk1"]);
  });

  it("treats imported and community skills as untrusted", () => {
    expect(isUntrustedSource("imported_file")).toBe(true);
    expect(isUntrustedSource("community")).toBe(true);
    expect(isUntrustedSource("manual")).toBe(false);
  });

  it("accepts only .md, .markdown and .zip files", () => {
    expect(hasImportableExtension("SKILL.MD")).toBe(true);
    expect(hasImportableExtension("skill.markdown")).toBe(true);
    expect(hasImportableExtension("bundle.zip")).toBe(true);
    expect(hasImportableExtension("run.sh")).toBe(false);
  });

  it("accepts only https links", () => {
    expect(isImportableUrl(" https://example.com/SKILL.md ")).toBe(true);
    expect(isImportableUrl("http://example.com/SKILL.md")).toBe(false);
    expect(isImportableUrl("example.com/SKILL.md")).toBe(false);
  });

  it("lets only a skill that passed the injection check be enabled", () => {
    expect(canEnableSkill(SKILL)).toBe(true);
    expect(canEnableSkill({ ...SKILL, injection_check: { status: "unchecked", findings: [] } })).toBe(false);
    expect(canEnableSkill({ ...SKILL, injection_check: { status: "flagged", findings: [] } })).toBe(false);
  });

  it("encodes bytes as base64", () => {
    const bytes = new TextEncoder().encode("# Hi").buffer;

    expect(encodeBase64(bytes as ArrayBuffer)).toBe(btoa("# Hi"));
  });

  it("reports the first error key per invalid field", () => {
    const errors = getSkillFormErrorKeys({ name: " ", description: "", type: "custom", body: "  " });

    expect(errors).toEqual({
      name: "form.errors.nameRequired",
      description: "form.errors.descriptionRequired",
      body: "form.errors.bodyRequired",
    });
    expect(getSkillFormErrorKeys({ name: "a", description: "b", type: "custom", body: "c" })).toEqual({});
  });

  it("returns only the changed fields", () => {
    const values = { name: SKILL.name, description: SKILL.description, type: SKILL.type, body: "# New" };

    expect(getChangedSkillFields(SKILL, values)).toEqual({ body: "# New" });
  });
});

describe("buildSkillBodyDiff", () => {
  it("returns hunks only, with the counts the diff viewer shows", () => {
    expect(buildSkillBodyDiff("# Rule\n- old\n- same", "# Rule\n- new\n- extra\n- same")).toEqual({
      patch: "@@ -1,3 +1,4 @@\n # Rule\n-- old\n+- new\n+- extra\n - same",
      additions: 2,
      deletions: 1,
    });
  });

  it("has no missing-newline marker, which the viewer would show as a line", () => {
    expect(buildSkillBodyDiff("one", "two")?.patch).toBe("@@ -1,1 +1,1 @@\n-one\n+two");
  });

  it("ignores a missing line break at the end", () => {
    expect(buildSkillBodyDiff("- one", "- one\n- two")).toMatchObject({ additions: 1, deletions: 0 });
    expect(buildSkillBodyDiff("- one", "- one\n")?.patch).toBe("");
  });

  it("gives up on bodies that differ too much, instead of freezing the page", () => {
    const createBody = (prefix: string) => {
      return Array.from({ length: 1_500 }, (_value, index) => {
        return `${prefix}${index}`;
      }).join("\n");
    };

    expect(buildSkillBodyDiff(createBody("a"), createBody("b"))).toBeNull();
  });

  it("is empty when the bodies are equal", () => {
    expect(buildSkillBodyDiff("# Rule", "# Rule")).toEqual({ patch: "", additions: 0, deletions: 0 });
  });
});

describe("hasTextChange", () => {
  it("ignores a change of only the Enabled switch", () => {
    expect(hasTextChange({ enabled: true })).toBe(false);
    expect(hasTextChange({ enabled: true, body: "" })).toBe(true);
    expect(hasTextChange({ name: "edge-cases" })).toBe(true);
  });
});
