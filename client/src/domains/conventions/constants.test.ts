import { describe, it, expect } from "vitest";
import * as contract from "@devdigest/shared";
import { CONVENTION_RULE_MAX, EVIDENCE_FILES_MAX } from "./constants";

function acceptsEvidenceFiles(count: number): boolean {
  const input = {
    name: "repo-conventions",
    description: "Two conventions.",
    type: "convention",
    body: "# repo-conventions",
    evidence_files: new Array<string>(count).fill("src/a.ts"),
  };

  return contract.CreateSkillInput.safeParse(input).success;
}

describe("conventions constants", () => {
  it("match the contract limits", () => {
    expect(CONVENTION_RULE_MAX).toBe(contract.CONVENTION_RULE_MAX);
    expect(acceptsEvidenceFiles(EVIDENCE_FILES_MAX)).toBe(true);
    expect(acceptsEvidenceFiles(EVIDENCE_FILES_MAX + 1)).toBe(false);
  });
});
