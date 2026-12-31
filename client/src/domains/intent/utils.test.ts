import { describe, it, expect } from "vitest";
import type { IntentSource } from "@devdigest/shared";
import { isGeneratedAfter } from "@/domains/shared/utils";
import { getLowConfidenceReason } from "./utils";

describe("isGeneratedAfter", () => {
  const moment = Date.parse("2026-01-01T12:00:00.000Z");

  it.each([
    [null, false],
    ["2026-01-01T11:59:59.999Z", false],
    ["2026-01-01T12:00:00.000Z", false],
    ["2026-01-01T12:00:00.001Z", true],
  ])("is %s later than the moment: %s", (generatedAt, expected) => {
    expect(isGeneratedAfter(generatedAt, moment)).toBe(expected);
  });
});

describe("getLowConfidenceReason", () => {
  const TITLE: IntentSource = { kind: "title", label: "title", status: "used", reason: null };
  const FILES: IntentSource = { kind: "files", label: "files", status: "used", reason: null };
  const DESCRIPTION: IntentSource = { kind: "description", label: "description", status: "used", reason: null };
  const NO_DESCRIPTION: IntentSource = { ...DESCRIPTION, status: "missing", reason: "empty" };
  const ISSUE: IntentSource = { kind: "issue", label: "#1", status: "used", reason: null };
  const UNREAD_ISSUE: IntentSource = { ...ISSUE, status: "missing", reason: "unavailable" };

  it.each([
    ["nothing but the title and files was read", [TITLE, NO_DESCRIPTION, FILES, UNREAD_ISSUE], ["A"], "no_sources"],
    ["the scope is empty too, but nothing was read", [TITLE, NO_DESCRIPTION, FILES], [], "no_sources"],
    ["there is a description but no scope", [TITLE, DESCRIPTION, FILES], [], "empty_scope"],
    ["there is a description and a scope", [TITLE, DESCRIPTION, FILES], ["A"], "model_unsure"],
    ["an issue was read instead of a description", [TITLE, NO_DESCRIPTION, FILES, ISSUE], ["A"], "model_unsure"],
  ])("when %s", (_case, sources, inScope, expected) => {
    expect(getLowConfidenceReason({ sources, in_scope: inScope })).toBe(expected);
  });
});
