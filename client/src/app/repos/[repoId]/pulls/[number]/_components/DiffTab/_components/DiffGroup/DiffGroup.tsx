import React from "react";
import { useTranslations } from "next-intl";
import { Button, Icon } from "@devdigest/ui";
import type { PrFile, SmartDiffRole } from "@devdigest/shared";
import { DiffViewer, useOpenFiles, type DiffCommentApi, type IDiffNotes } from "@/components/diff-viewer";
import { COLLAPSED_ROLES, SMART_DIFF_ROLE_META } from "@/domains/reviews/constants";
import type { IDiffJump } from "@/domains/reviews/types";

interface IDiffGroupProps {
  role: SmartDiffRole;
  files: PrFile[];
  commenting: DiffCommentApi;
  notes: IDiffNotes;
  pathsWithFindings: Set<string>;
  /** The header stays this far from the top while its group scrolls by. */
  stickyTop: number;
  jump?: IDiffJump | null;
  onJumpDone?: () => void;
}

/**
 * One role's header and, while open, its files. An empty group can't be opened.
 * The button at the end of the header opens or closes all of the group's files.
 */
export function DiffGroup({
  role,
  files,
  commenting,
  notes,
  pathsWithFindings,
  stickyTop,
  jump,
  onJumpDone,
}: IDiffGroupProps) {
  const t = useTranslations("prReview");
  const [isOpen, setIsOpen] = React.useState(!COLLAPSED_ROLES.includes(role));
  // Only a jump to one of this group's files: the file can still move here when the groups reload.
  const hasJumpFile = files.some((file) => {
    return file.path === jump?.path;
  });
  const ownJump = jump && hasJumpFile ? jump : null;
  // Kept here, so the files stay as they were after closing and opening the group.
  const openFiles = useOpenFiles(false, ownJump);
  const [handledJump, setHandledJump] = React.useState<IDiffJump | null>(null);

  if (ownJump && ownJump !== handledJump) {
    setHandledJump(ownJump);
    setIsOpen(true);
  }

  const groupRef = React.useRef<HTMLDivElement>(null);
  const headerRef = React.useRef<HTMLDivElement>(null);

  const isEmpty = files.length === 0;
  const isExpanded = isOpen && !isEmpty;
  const filesWithFindingsCount = files.filter((file) => {
    return pathsWithFindings.has(file.path);
  }).length;
  const Chevron = isExpanded ? Icon.ChevronDown : Icon.ChevronRight;
  const { labelKey, descriptionKey, color } = SMART_DIFF_ROLE_META[role];
  const label = t(labelKey);

  // One open file is enough to offer closing. In a closed group no file shows, so it offers opening.
  const canCollapseFiles = isExpanded && files.some(openFiles.isFileOpen);
  const allFilesLabel = t(canCollapseFiles ? "smartDiff.collapseAllFiles" : "smartDiff.expandAllFiles", {
    group: label,
  });

  const handleAllFilesClick = () => {
    const groupTop = groupRef.current?.getBoundingClientRect().top ?? 0;
    const headerTop = headerRef.current?.getBoundingClientRect().top ?? 0;

    // The header is stuck, so the group starts above the screen. Without this, closing
    // the files would leave the user in some later group.
    if (canCollapseFiles && headerTop > groupTop) {
      groupRef.current?.scrollIntoView();
    }

    openFiles.setFilesOpen(files, !canCollapseFiles);
    setIsOpen(true);
  };

  return (
    <div ref={groupRef} style={{ scrollMarginTop: stickyTop }}>
      {/* A direct child of the group, so the next group's header pushes it away. Above the
          lines' "+" button, below the PR header. The background hides what scrolls under it. */}
      <div ref={headerRef} className="sticky z-2 bg-bg-primary" style={{ top: stickyTop }}>
        <div className="flex items-center rounded-md border border-border bg-bg-surface pr-2">
          <h3 className="min-w-0 flex-1">
            <button
              type="button"
              aria-expanded={isExpanded}
              disabled={isEmpty}
              onClick={() => setIsOpen((wasOpen) => !wasOpen)}
              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] font-semibold text-text-primary disabled:cursor-default! disabled:text-text-muted"
            >
              <Chevron aria-hidden="true" size={13} className={isEmpty ? "shrink-0 opacity-40" : "shrink-0"} />
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: color }} />
              <span className="shrink-0 whitespace-nowrap">{label}</span>
              {/* The only part that gives way on a narrow screen. */}
              <span className="min-w-0 flex-1 truncate text-xs font-normal text-text-muted">{t(descriptionKey)}</span>
              <span className="flex shrink-0 items-center gap-3 whitespace-nowrap text-xs font-normal text-text-muted">
                {filesWithFindingsCount > 0 && (
                  // `relative` keeps the screen-reader text inside the header.
                  <span className="relative flex items-center gap-1.5">
                    <span aria-hidden="true" className="size-2 rounded-full bg-crit" />
                    <span aria-hidden="true" className="tnum">
                      {filesWithFindingsCount}
                    </span>
                    <span className="sr-only">{t("smartDiff.filesWithFindings", { count: filesWithFindingsCount })}</span>
                  </span>
                )}
                <span>{t("smartDiff.filesCount", { count: files.length })}</span>
              </span>
            </button>
          </h3>
          <Button
            type="button"
            kind="ghost"
            size="sm"
            icon="ChevronsUpDown"
            style={{ padding: 3 }}
            title={allFilesLabel}
            aria-label={allFilesLabel}
            disabled={isEmpty}
            onClick={handleAllFilesClick}
          />
        </div>
      </div>

      {isExpanded && (
        <div className="mt-2.5">
          <DiffViewer
            files={files}
            commenting={commenting}
            notes={notes}
            openFiles={openFiles}
            jump={ownJump}
            onJumpDone={onJumpDone}
          />
        </div>
      )}
    </div>
  );
}
