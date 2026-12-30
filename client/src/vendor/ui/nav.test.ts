import { describe, it, expect } from "vitest";
import { NAV, resolveHref } from "./nav";

describe("sidebar navigation", () => {
  it('has "Project Context" in WORKSPACE, leading to the page of the active repository', () => {
    const workspace = NAV.find((group) => group.section === "WORKSPACE")!;
    const item = workspace.items.find((candidate) => candidate.label === "Project Context")!;

    expect(resolveHref(item.href, "r1")).toBe("/repos/r1/context");
  });
});
