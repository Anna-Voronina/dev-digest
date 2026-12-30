/* RawDocumentText — a document's text exactly as a review sends it: plain React text, with a
   code in place of each invisible character. */
"use client";

import { useMemo } from "react";
import { splitByInvisibleCharacters } from "@/domains/project-context/utils";

interface IRawDocumentTextProps {
  text: string;
}

export function RawDocumentText({ text }: IRawDocumentTextProps) {
  // A document has up to 100 KB, and every character is checked.
  const parts = useMemo(() => splitByInvisibleCharacters(text), [text]);

  return (
    <pre className="mono m-0 whitespace-pre-wrap text-xs leading-relaxed text-text-secondary [overflow-wrap:anywhere]">
      {parts.map((part, index) => {
        return part.isMark ? (
          // The parts of one text never change their order.
          <span key={index} className="rounded bg-warn-bg px-0.5 font-semibold text-warn">
            {part.value}
          </span>
        ) : (
          part.value
        );
      })}
    </pre>
  );
}
