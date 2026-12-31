import { describe, it, expect } from "vitest";
import { isGeneratedAfter } from "./utils";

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
