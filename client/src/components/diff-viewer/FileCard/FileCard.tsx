/* FileCard — one collapsible file in the diff: header (path, +/- stat, comment
   count, a dot for marked notes) and, when open, its parsed lines with their
   notes and threads, plus unplaced notes and outdated comments. A jump to the
   file scrolls to its line, or else its header, and marks them for a moment. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { PrFile } from "@/lib/types";
import type { IDiffJump } from "@/domains/reviews/types";
import { parsePatch, type Line } from "../helpers";
import {
  buildThreads,
  keysForLine,
  partitionThreads,
  type CommentThread,
  type DiffCommentApi,
  cs,
} from "../comments";
import { placeNotes, type IDiffNote, type IDiffNotes } from "../notes";
import { s, chevronFor, fileCardFor } from "../styles";
import { CodeLine } from "../CodeLine";
import { OutdatedComments } from "../OutdatedComments";

/** How long the file and the line of a jump stay marked. */
const JUMP_MARK_MS = 2_000;

/** Threads anchored to a given parsed line (RIGHT=new, LEFT=old). */
function threadsForLine(ln: Line, matched: Map<string, CommentThread[]>): CommentThread[] {
  if (matched.size === 0) return [];
  const out: CommentThread[] = [];
  for (const key of keysForLine(ln)) {
    const list = matched.get(key);
    if (list) out.push(...list);
  }
  return out;
}

/** Notes anchored to a given parsed line (new-file side only). */
function getNotesForLine(line: Line, notesByKey: Map<string, IDiffNote[]>): IDiffNote[] {
  return keysForLine(line).flatMap((key) => {
    return notesByKey.get(key) ?? [];
  });
}

export function FileCard({
  file,
  commenting,
  notes,
  isOpen,
  onToggle,
  jump,
  onJumpDone,
}: {
  file: PrFile;
  commenting?: DiffCommentApi;
  notes?: IDiffNotes;
  isOpen: boolean;
  onToggle: () => void;
  /** Set only when the jump is to this file. */
  jump?: IDiffJump | null;
  onJumpDone?: () => void;
}) {
  const t = useTranslations("shell");
  const lines = React.useMemo(() => parsePatch(file.patch), [file.patch]);

  // Group this file's comments into threads, then split into ones we can anchor
  // to a rendered line vs. "outdated" (GitHub dropped the line / it's not here).
  const comments = commenting?.comments;
  const { matched, outdated } = React.useMemo(() => {
    if (!comments) return { matched: new Map<string, CommentThread[]>(), outdated: [] };
    const fileThreads = buildThreads(comments.filter((c) => c.path === file.path));
    const renderedKeys = new Set<string>();
    for (const ln of lines) for (const k of keysForLine(ln)) renderedKeys.add(k);
    return partitionThreads(fileThreads, renderedKeys);
  }, [comments, file.path, lines]);

  const noteItems = notes?.items;
  const { notesByKey, unplacedNotes, hasMarkedNote } = React.useMemo(() => {
    const fileNotes = (noteItems ?? []).filter((note) => {
      return note.path === file.path;
    });
    const isMarked = fileNotes.some((note) => {
      return note.mark !== null;
    });

    return { ...placeNotes(fileNotes, lines), hasMarkedNote: isMarked };
  }, [noteItems, file.path, lines]);

  const commentCount = commenting
    ? commenting.comments.filter((c) => c.path === file.path).length
    : 0;

  const headerRef = React.useRef<HTMLDivElement>(null);
  const jumpRowRef = React.useRef<HTMLDivElement>(null);
  const [markedJump, setMarkedJump] = React.useState<IDiffJump | null>(null);
  // The pending jump counts too, so that the row has its ref before the effect scrolls to it.
  const jumpLine = (jump ?? markedJump)?.line ?? null;

  React.useEffect(() => {
    const header = headerRef.current;

    if (!jump || !isOpen || !header) {
      return;
    }

    header.focus({ preventScroll: true });
    // To the middle of the window, where the sticky headers can't hide it.
    (jumpRowRef.current ?? header).scrollIntoView({ block: "center" });
    setMarkedJump(jump);
    onJumpDone?.();
  }, [jump, isOpen, onJumpDone]);

  // Apart from the effect above, which `onJumpDone` ends at once by clearing the jump.
  React.useEffect(() => {
    if (!markedJump) {
      return;
    }

    const timer = setTimeout(() => {
      setMarkedJump(null);
    }, JUMP_MARK_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [markedJump]);

  return (
    <div style={fileCardFor(markedJump !== null)}>
      <div ref={headerRef} tabIndex={-1} onClick={onToggle} style={s.fileHeader}>
        <Icon.ChevronRight size={13} style={chevronFor(isOpen)} />
        <Icon.FileText size={14} style={s.fileIcon} />
        <span className="mono" style={s.filePath}>
          {file.path}
        </span>
        {hasMarkedNote && <span role="img" aria-label={notes?.markedFileLabel} style={s.fileDot} />}
        <span className="mono tnum" style={s.fileStat}>
          <span style={s.addText}>+{file.additions}</span>{" "}
          <span style={s.delText}>−{file.deletions}</span>
        </span>
        {commentCount > 0 && (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              flexShrink: 0,
              fontSize: 12,
              color: "var(--text-muted)",
            }}
          >
            <Icon.MessageSquare size={12} />
            {commentCount}
          </span>
        )}
      </div>
      {isOpen && (
        <div style={s.fileBody}>
          {lines.length === 0 ? (
            <div style={s.noDiff}>{t("diffViewer.noDiffText")}</div>
          ) : (
            lines.map((ln, i) => (
              <CodeLine
                // The line numbers too: a changed patch must not move an open composer to another line.
                key={`${i}:${ln.oldNo}:${ln.newNo}`}
                ln={ln}
                path={file.path}
                threads={threadsForLine(ln, matched)}
                commenting={commenting}
                notes={getNotesForLine(ln, notesByKey)}
                isNoteContentVisible={notes?.isContentVisible}
                rowRef={jumpLine !== null && ln.newNo === jumpLine ? jumpRowRef : undefined}
                isMarked={markedJump !== null && markedJump.line !== null && ln.newNo === markedJump.line}
              />
            ))
          )}
          {notes?.isContentVisible && unplacedNotes.length > 0 && (
            <div style={cs.outdatedWrap}>
              <span style={cs.outdatedTitle}>{notes.unplacedTitle}</span>
              {unplacedNotes.map((note) => {
                return <React.Fragment key={note.id}>{note.content}</React.Fragment>;
              })}
            </div>
          )}
          {commenting && commenting.showComments && <OutdatedComments threads={outdated} />}
        </div>
      )}
    </div>
  );
}
