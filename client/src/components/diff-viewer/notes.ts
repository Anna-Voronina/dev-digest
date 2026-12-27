/* Notes: extra content the caller puts under lines of the DiffViewer.
   The types of that slot + the pure rule that places a note on a line. */
import type { ReactNode } from "react";
import type { IconName } from "@devdigest/ui";
import { keysForLine, lineKey } from "./comments";
import type { Line } from "./helpers";

/** How a line with a note is marked. */
export interface IDiffLineMark {
  color: string;
  icon: IconName;
  label: string;
}

/** Extra content for one line, such as a review finding. The viewer doesn't know what it is. */
export interface IDiffNote {
  id: string;
  path: string;
  /** Line number in the new version of the file. */
  line: number;
  /** Marks the line and gives its file a dot; null for a note that no longer counts. */
  mark: IDiffLineMark | null;
  content: ReactNode;
}

/** What the viewer needs to show notes. */
export interface IDiffNotes {
  /** Notes on the same line show in this order; the first with a mark decides the line's mark. */
  items: IDiffNote[];
  /** When false, only the content is hidden: dots and marks stay. */
  isContentVisible: boolean;
  /** Accessible name of the file's dot. */
  markedFileLabel: string;
  /** Title of the block for notes without a matching line. */
  unplacedTitle: string;
}

/**
 * Split one file's notes into those whose line is in the parsed patch (keyed like
 * comment threads) and the unplaced rest. Both keep the given order.
 */
export function placeNotes(
  notes: IDiffNote[],
  lines: Line[],
): { notesByKey: Map<string, IDiffNote[]>; unplacedNotes: IDiffNote[] } {
  const renderedKeys = new Set(
    lines.flatMap((line) => {
      return keysForLine(line);
    }),
  );

  const notesByKey = new Map<string, IDiffNote[]>();
  const unplacedNotes: IDiffNote[] = [];

  for (const note of notes) {
    const key = lineKey("RIGHT", note.line);

    if (key !== null && renderedKeys.has(key)) {
      notesByKey.set(key, [...(notesByKey.get(key) ?? []), note]);
    } else {
      unplacedNotes.push(note);
    }
  }

  return { notesByKey, unplacedNotes };
}
