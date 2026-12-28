import { describe, it, expect } from "vitest";
import { getBlastRadiusQueryOptions, getPrHistoryQueryOptions } from "./queries";

describe("blast queries", () => {
  it("toasts a failed map, but not the prior PRs, whose block shows its own error", () => {
    expect(getPrHistoryQueryOptions("pr-1", "head", []).meta).toEqual({ showsOwnError: true });
    expect(getBlastRadiusQueryOptions("pr-1", "head", []).meta).toBeUndefined();
  });
});
