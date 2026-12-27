import { describe, it, expect } from "vitest";
import { parsePatch } from "./helpers";

describe("parsePatch", () => {
  it("leaves out the no-newline marker and keeps the line numbers after it right", () => {
    const lines = parsePatch(
      "@@ -1,2 +1,3 @@\n const a = 1;\n-const b = 2;\n\\ No newline at end of file\n+const b = 3;\n+const c = 4;\n\\ No newline at end of file",
    );

    expect(lines).toEqual([
      { kind: "hunk", text: "@@ -1,2 +1,3 @@" },
      { kind: "ctx", text: "const a = 1;", oldNo: 1, newNo: 1 },
      { kind: "del", text: "const b = 2;", oldNo: 2 },
      { kind: "add", text: "const b = 3;", newNo: 2 },
      { kind: "add", text: "const c = 4;", newNo: 3 },
    ]);
  });

  it("keeps code lines that start with a backslash", () => {
    const lines = parsePatch("@@ -1 +1,2 @@\n \\begin{document}\n+\\end{document}");

    expect(lines.slice(1)).toEqual([
      { kind: "ctx", text: "\\begin{document}", oldNo: 1, newNo: 1 },
      { kind: "add", text: "\\end{document}", newNo: 2 },
    ]);
  });
});
