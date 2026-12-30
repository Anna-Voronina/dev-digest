/* DocumentRow — one document in a Context tab: drag handle (dimmed and disabled for a
   document that isn't attached and while a filter is set), checkbox, file name, folder,
   the mark of an unusable document, type, tokens and the preview button. */
"use client";

import { useTranslations } from "next-intl";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button, Checkbox, Icon, BreakablePath } from "@devdigest/ui";
import { DocumentProblemBadge } from "@/app/_components/DocumentProblemBadge";
import { DocumentTypeBadge } from "@/app/_components/DocumentTypeBadge";
import type { IAttachableDocumentRow } from "@/domains/project-context/types";
import {
  checkIsAttachedOrSent,
  checkIsAttachLocked,
  getFileName,
  getFolder,
} from "@/domains/project-context/utils";
import { formatTokenCount, NO_VALUE } from "@/lib/format-cost";

interface IDocumentRowProps {
  row: IAttachableDocumentRow;
  /** False for a row that isn't attached and while a filter hides rows; the handle stays, dimmed. */
  canReorder: boolean;
  /** The agent's active skills that have the document too, in the agent's skill order. */
  skillNames?: string[];
  onToggle: (path: string, isAttached: boolean) => void;
  onPreview: (path: string) => void;
}

export function DocumentRow({ row, canReorder, skillNames = [], onToggle, onPreview }: IDocumentRowProps) {
  const t = useTranslations("context");
  const { path, type, problem, tokens, isAttached, isSaved } = row;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: path,
    // `disabled: true` would stop only dragging; other rows could still be dropped on this one.
    disabled: { draggable: !canReorder, droppable: !canReorder },
    attributes: { roleDescription: t("tab.drag.role") },
  });
  const folder = getFolder(path);
  // A saved document can be checked again until the save.
  const isLocked = checkIsAttachLocked(problem, isAttached || isSaved);
  const hasSkillNote = skillNames.length > 0;
  const isSent = checkIsAttachedOrSent(row, hasSkillNote);
  // A review skips an unusable document, so then the note says that instead.
  let noteKey = isAttached ? "tab.alsoFromSkills" : "tab.sentThroughSkills";

  if (problem !== null) {
    noteKey = "dialog.skippedSkills";
  }

  const handleToggle = (nextIsAttached: boolean) => {
    onToggle(path, nextIsAttached);
  };

  const handlePreview = () => {
    onPreview(path);
  };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`flex items-center gap-2.5 rounded-[7px] border border-border px-3 py-2 ${
        isAttached ? "bg-bg-hover" : "bg-bg-elevated"
      } ${isSent ? "" : "opacity-70"} ${isDragging ? "relative z-10 shadow-lg" : ""}`}
    >
      {/* `!` on the cursors, because the kit's global `button` cursor wins over a class. */}
      <button
        {...attributes}
        {...listeners}
        ref={setActivatorNodeRef}
        type="button"
        disabled={!canReorder}
        title={isAttached && !canReorder ? t("tab.drag.paused") : undefined}
        aria-label={t("tab.drag.handle", { path })}
        className={`flex h-6 w-6 shrink-0 cursor-grab! touch-none items-center justify-center rounded border-none bg-transparent text-text-muted active:cursor-grabbing! disabled:cursor-not-allowed! disabled:opacity-40 ${
          isAttached ? "" : "pointer-events-none"
        }`}
      >
        <Icon.Menu size={14} />
      </button>
      <Checkbox
        checked={isAttached}
        onChange={handleToggle}
        disabled={isLocked}
        label={<span className="sr-only">{t("tab.attachPath", { path })}</span>}
      />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        <span className="mono text-[13px] font-semibold">
          <BreakablePath path={getFileName(path)} />
        </span>
        {folder && (
          <span className="mono text-[11px] text-text-muted">
            <BreakablePath path={folder} />
          </span>
        )}
        {hasSkillNote && (
          // A row that isn't sent is dimmed, so its note starts from the brightest color.
          <span className={`w-full text-xs [overflow-wrap:anywhere] ${isSent ? "text-text-secondary" : "text-text-primary"}`}>
            {t(noteKey, { count: skillNames.length, names: skillNames.join(", ") })}
          </span>
        )}
      </span>
      {problem && <DocumentProblemBadge problem={problem} />}
      {type && <DocumentTypeBadge type={type} />}
      <span className="mono shrink-0 text-xs text-text-muted">
        {t("document.tokens", { tokens: tokens === null ? NO_VALUE : formatTokenCount(tokens) })}
      </span>
      <Button
        kind="ghost"
        size="sm"
        icon="Eye"
        // `!`, because the kit sets these inline. The hover background would be the attached row's own color.
        className="bg-bg-surface! border-border! enabled:hover:border-text-muted! enabled:hover:text-text-primary! disabled:text-text-secondary!"
        onClick={handlePreview}
        disabled={problem === "missing"}
        aria-label={t("tab.previewPath", { path })}
        title={t("tab.previewPath", { path })}
      />
    </li>
  );
}
