import { describe, it, expect } from "vitest";
import { githubEditUrl } from "./github-urls";

describe("githubEditUrl", () => {
  it("opens GitHub's editor on the branch, with the parts of branch and path encoded", () => {
    expect(githubEditUrl("acme/api", "release/v 2", "docs/my guide#1.md")).toBe(
      "https://github.com/acme/api/edit/release/v%202/docs/my%20guide%231.md",
    );
  });
});
