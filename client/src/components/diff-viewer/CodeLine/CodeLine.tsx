/* CodeLine — one rendered diff line: gutter number, +/- sign, text, plus the
   hover "+" affordance, the mark of a noted line, any anchored notes and comment
   threads, and an inline composer. The line of a jump can be scrolled to and marked. */
"use client";

import React from "react";
import { Icon } from "@devdigest/ui";
import {
  commentTargetFor,
  getDraftKey,
  type CommentThread,
  type DiffCommentApi,
  cs,
} from "../comments";
import { type Line } from "../helpers";
import type { IDiffNote } from "../notes";
import { s, lineRowFor, lineSignFor } from "../styles";
import { CommentThreadView } from "../CommentThreadView";
import { InlineComposer } from "../InlineComposer";

export function CodeLine({
  ln,
  path,
  threads,
  commenting,
  notes,
  isNoteContentVisible,
  rowRef,
  isMarked,
}: {
  ln: Line;
  path: string;
  threads: CommentThread[];
  commenting?: DiffCommentApi;
  notes?: IDiffNote[];
  isNoteContentVisible?: boolean;
  /** On the row of code itself, without its notes and threads. */
  rowRef?: React.Ref<HTMLDivElement>;
  isMarked?: boolean;
}) {
  const [hover, setHover] = React.useState(false);
  // A line with an unsent comment starts with its composer open.
  const [composing, setComposing] = React.useState(() => {
    const draftTarget = commentTargetFor(ln);

    if (!draftTarget) {
      return false;
    }

    return commenting?.drafts?.has(getDraftKey({ path, ...draftTarget })) ?? false;
  });

  if (ln.kind === "hunk") {
    return (
      <div className="mono" style={s.hunk}>
        {ln.text}
      </div>
    );
  }

  const sign = ln.kind === "add" ? "+" : ln.kind === "del" ? "−" : "";
  const target = commenting?.canComment ? commentTargetFor(ln) : null;
  const showAdd = hover && !!target && !composing;
  const mark = notes?.find((note) => {
    return note.mark !== null;
  })?.mark;
  const MarkIcon = mark ? Icon[mark.icon] : null;

  return (
    <div
      style={cs.rowWrap}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div ref={rowRef} style={lineRowFor(ln.kind, mark?.color, isMarked)}>
        <span className="mono tnum" style={{ ...s.lineNo, position: "relative" }}>
          {showAdd && target && (
            <button
              type="button"
              title="Add a comment on this line"
              aria-label="Add a comment on this line"
              onClick={() => setComposing(true)}
              style={cs.addBtn}
            >
              +
            </button>
          )}
          {ln.newNo ?? ln.oldNo ?? ""}
        </span>
        <span className="mono" style={lineSignFor(ln.kind)}>
          {sign}
        </span>
        <span className="mono" style={s.lineText}>
          {ln.text || " "}
        </span>
        {mark && MarkIcon && (
          <span style={{ ...s.lineMark, color: mark.color }}>
            <MarkIcon size={12} />
            {mark.label}
          </span>
        )}
      </div>

      {isNoteContentVisible &&
        notes?.map((note) => {
          return (
            <div key={note.id} style={cs.thread}>
              {note.content}
            </div>
          );
        })}

      {commenting &&
        commenting.showComments &&
        threads.map((th) => (
          <CommentThreadView key={th.rootId} thread={th} commenting={commenting} path={path} />
        ))}

      {commenting && composing && target && (
        <InlineComposer
          commenting={commenting}
          path={path}
          line={target.line}
          side={target.side}
          onClose={() => setComposing(false)}
        />
      )}
    </div>
  );
}
