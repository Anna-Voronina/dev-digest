import React from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { PrFile, SmartDiffRole } from "@devdigest/shared";
import { DiffViewer, type DiffCommentApi, type IDiffNotes } from "@/components/diff-viewer";
import { COLLAPSED_ROLES, SMART_DIFF_ROLE_META } from "@/domains/reviews/constants";

interface IDiffGroupProps {
  role: SmartDiffRole;
  files: PrFile[];
  commenting: DiffCommentApi;
  notes: IDiffNotes;
  pathsWithFindings: Set<string>;
  /** The header stays this far from the top while its group scrolls by. */
  stickyTop: number;
}

/** One role's header and, while open, its files. An empty group can't be opened. */
export function DiffGroup({ role, files, commenting, notes, pathsWithFindings, stickyTop }: IDiffGroupProps) {
  const t = useTranslations("prReview");
  const [isOpen, setIsOpen] = React.useState(!COLLAPSED_ROLES.includes(role));

  const isEmpty = files.length === 0;
  const isExpanded = isOpen && !isEmpty;
  const filesWithFindingsCount = files.filter((file) => {
    return pathsWithFindings.has(file.path);
  }).length;
  const Chevron = isExpanded ? Icon.ChevronDown : Icon.ChevronRight;
  const { labelKey, descriptionKey, color } = SMART_DIFF_ROLE_META[role];

  return (
    <div>
      {/* A direct child of the group, so the next group's header pushes it away. Above the
          lines' "+" button, below the PR header. The background hides what scrolls under it. */}
      <h3 className="sticky z-2 bg-bg-primary" style={{ top: stickyTop }}>
        <button
          type="button"
          aria-expanded={isExpanded}
          disabled={isEmpty}
          onClick={() => setIsOpen((wasOpen) => !wasOpen)}
          className="flex w-full items-center gap-2 rounded-md border border-border bg-bg-surface px-3 py-2 text-left text-[13px] font-semibold text-text-primary disabled:cursor-default! disabled:text-text-muted"
        >
          {/* The empty box keeps the labels aligned when there is no chevron. */}
          <span aria-hidden="true" className="flex w-[13px] shrink-0">
            {!isEmpty && <Chevron size={13} />}
          </span>
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-xs" style={{ backgroundColor: color }} />
          <span className="shrink-0 whitespace-nowrap">{t(labelKey)}</span>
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

      {isExpanded && (
        <div className="mt-2.5">
          <DiffViewer files={files} commenting={commenting} notes={notes} />
        </div>
      )}
    </div>
  );
}
