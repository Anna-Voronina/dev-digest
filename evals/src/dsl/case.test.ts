import { describe, expect, test } from "vitest";
import { hasReadFile } from "./case.js";

describe("hasReadFile", () => {
  test.each([
    ["an absolute path", "/repo/server/AGENTS.md"],
    ["a path relative to the repo root", "server/AGENTS.md"],
    ["a relative path that starts with a dot", "./server/AGENTS.md"],
  ])("finds the file by %s", (_kind, file) => {
    // The form of the path depends on the model, so each one counts.
    expect(hasReadFile(["/repo/AGENTS.md", file], "server/AGENTS.md")).toBe(true);
  });

  test.each([
    ["a folder whose name only ends the same", ["/repo/mcp-server/AGENTS.md"]],
    ["the same folder name without the full path", ["mcp-server/AGENTS.md"]],
    ["a file whose name only starts the same", ["/repo/server/AGENTS.md.bak"]],
    ["the file with this name in the repo root", ["/repo/AGENTS.md"]],
    ["no files at all", []],
  ])("doesn't accept %s", (_kind, filesRead) => {
    // Another guide must not pass for the expected one.
    expect(hasReadFile(filesRead, "server/AGENTS.md")).toBe(false);
  });
});
