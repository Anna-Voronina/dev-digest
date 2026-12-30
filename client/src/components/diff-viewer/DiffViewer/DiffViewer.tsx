/* DiffViewer — basic GitHub-style unified diff viewer. Renders real PrFile.patch
   (unified-diff text from the F1 API) as a list of collapsible FileCards.
   Optional inline comments (Files changed tab): hover a line → "+" → comment,
   posted live to GitHub; existing GitHub review comments render inline.
   Optional notes: the caller's own content under lines of the new version. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { PrFile } from "@/lib/types";
import type { IDiffJump } from "@/domains/reviews/types";
import { type DiffCommentApi } from "../comments";
import type { IDiffNotes } from "../notes";
import { s } from "../styles";
import { useOpenFiles, type IOpenFiles } from "../useOpenFiles";
import { FileCard } from "../FileCard";

export function DiffViewer({
  files,
  commenting,
  notes,
  isExpandedByDefault,
  openFiles,
  jump,
  onJumpDone,
}: {
  files: PrFile[];
  commenting?: DiffCommentApi;
  notes?: IDiffNotes;
  /** Open every file at first, also long ones. */
  isExpandedByDefault?: boolean;
  /** From `useOpenFiles`, to control the files from outside. Without it the viewer keeps them itself. */
  openFiles?: IOpenFiles;
  /** A file to open, scroll to and mark. With `openFiles`, its owner opens the file. */
  jump?: IDiffJump | null;
  /** Called once the jump's file is shown, so that it isn't repeated. */
  onJumpDone?: () => void;
}) {
  const t = useTranslations("shell");
  const ownOpenFiles = useOpenFiles(isExpandedByDefault, jump);
  const { isFileOpen, toggleFile } = openFiles ?? ownOpenFiles;

  if (!files || files.length === 0) {
    return <div style={s.empty}>{t("diffViewer.noChangedFiles")}</div>;
  }
  return (
    <div style={s.list}>
      {files.map((file) => {
        return (
          <FileCard
            key={file.path}
            file={file}
            commenting={commenting}
            notes={notes}
            isOpen={isFileOpen(file)}
            onToggle={() => toggleFile(file)}
            jump={jump?.path === file.path ? jump : null}
            onJumpDone={onJumpDone}
          />
        );
      })}
    </div>
  );
}
