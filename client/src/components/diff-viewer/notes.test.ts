import { describe, it, expect } from "vitest";
import { parsePatch } from "./helpers";
import { placeNotes, type IDiffNote } from "./notes";

function createNote(id: string, line: number): IDiffNote {
  return { id, path: "src/a.ts", line, mark: null, content: id };
}

function listIds(notes: IDiffNote[] | undefined): string[] {
  return (notes ?? []).map((note) => {
    return note.id;
  });
}

describe("placeNotes", () => {
  // New lines 5 (context) and 6 (added); old line 6 is deleted.
  const lines = parsePatch("@@ -5,2 +5,2 @@\n const a = 1;\n-const b = 2;\n+const b = 3;");

  it("places notes on added and context lines, and keeps the given order on one line", () => {
    const { notesByKey, unplacedNotes } = placeNotes(
      [createNote("on-added-first", 6), createNote("on-context", 5), createNote("on-added-second", 6)],
      lines,
    );

    expect(notesByKey.size).toBe(2);
    expect(listIds(notesByKey.get("RIGHT:6"))).toEqual(["on-added-first", "on-added-second"]);
    expect(listIds(notesByKey.get("RIGHT:5"))).toEqual(["on-context"]);
    expect(unplacedNotes).toEqual([]);
  });

  it("leaves a note unplaced when its line isn't in the patch or there is no patch", () => {
    const outside = placeNotes([createNote("far", 40), createNote("near", 5)], lines);
    const withoutPatch = placeNotes([createNote("first", 1), createNote("second", 2)], parsePatch(null));

    expect(listIds(outside.unplacedNotes)).toEqual(["far"]);
    expect(withoutPatch.notesByKey.size).toBe(0);
    expect(listIds(withoutPatch.unplacedNotes)).toEqual(["first", "second"]);
  });
});
