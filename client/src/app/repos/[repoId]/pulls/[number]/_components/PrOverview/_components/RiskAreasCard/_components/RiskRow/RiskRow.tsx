/* RiskRow — one risk of the brief as a block. Closed it shows the name of its first file
   and how many more there are, open its explanation and all its files. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, BreakablePath, Icon, type IconName } from "@devdigest/ui";
import type { Risk, RiskKind, RiskSeverity } from "@devdigest/shared";
import { getRiskFileKey } from "@/domains/brief/utils";
import type { IMissingFile } from "@/domains/brief/types";
import { getFileName } from "@/domains/project-context/utils";
import { FileNotInDiff } from "../../../FileNotInDiff";
import { SplitPath } from "../../../SplitPath";

const KIND_ICONS: Record<RiskKind, IconName> = {
  security: "Shield",
  db_migration: "Database",
  breaking_api: "AlertOctagon",
  perf: "Zap",
  deps: "Boxes",
  other: "AlertTriangle",
};

const SEVERITY_ICON_CLASSES: Record<RiskSeverity, string> = {
  high: "text-crit",
  medium: "text-warn",
  low: "text-info",
};

const SEVERITY_BADGE_COLORS: Record<RiskSeverity, { color: string; bg: string }> = {
  high: { color: "var(--crit)", bg: "var(--crit-bg)" },
  medium: { color: "var(--warn)", bg: "var(--warn-bg)" },
  low: { color: "var(--info)", bg: "var(--info-bg)" },
};

/**
 * The toggle's `::after` layer covers the whole header, so a click anywhere on it opens the
 * row, and the focus ring goes around that layer. What lies above the layer keeps its own clicks.
 */
const TOGGLE_CLASSES =
  "flex w-full items-start gap-2.5 px-3 text-left after:absolute after:inset-0 after:rounded-md after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-1 focus-visible:after:outline-accent";

/** As far in as the title: the header's padding, the kind's icon and the gap after it. */
const INDENT_CLASSES = "pl-9 pr-3";

/** A file that opens on Files changed. */
const FILE_BUTTON_CLASSES = "group/file max-w-full rounded-sm text-left text-xs";

const FILE_NAME_CLASSES =
  "underline-offset-4 group-hover/file:underline group-focus-visible/file:underline";

interface IRiskRowProps {
  risk: Risk;
  /** The risk's place in the list, which tells its files apart from another risk's. */
  index: number;
  missingFile: IMissingFile | null;
  onFileClick: (itemKey: string, path: string) => void;
}

export function RiskRow({ risk, index, missingFile, onFileClick }: IRiskRowProps) {
  const t = useTranslations("brief.risks");
  const [isOpen, setIsOpen] = React.useState(false);
  const KindIcon = Icon[KIND_ICONS[risk.kind]];
  const [firstPath] = risk.file_refs;
  const hiddenCount = risk.file_refs.length - 1;
  const firstItemKey = firstPath === undefined ? null : getRiskFileKey(index, firstPath);

  return (
    // `isolate`, or what lies above the toggle's layer also lies above the page's sticky header.
    <li className="isolate rounded-md border border-border">
      {/* `relative` bounds the toggle's layer and keeps the screen-reader text inside. */}
      <div
        className={`relative flex flex-col items-start ${
          isOpen ? "rounded-t-md border-b border-border bg-bg-surface" : "rounded-md hover:bg-bg-hover"
        }`}
      >
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((wasOpen) => !wasOpen)}
          className={`${TOGGLE_CLASSES} ${isOpen || !firstPath ? "py-2.5" : "pb-1 pt-2.5"}`}
        >
          <KindIcon aria-hidden="true" size={14} className={`mt-0.5 shrink-0 ${SEVERITY_ICON_CLASSES[risk.severity]}`} />
          <span className="sr-only">{t(`kind.${risk.kind}`)}: </span>
          <span className="min-w-0 flex-1 text-[13px] font-semibold text-text-primary [overflow-wrap:anywhere]">
            {risk.title}
          </span>
          <Badge color={SEVERITY_BADGE_COLORS[risk.severity].color} bg={SEVERITY_BADGE_COLORS[risk.severity].bg}>
            {t(`severity.${risk.severity}`)}
          </Badge>
          <Icon.ChevronDown
            aria-hidden="true"
            size={15}
            className={`mt-0.5 shrink-0 text-text-muted transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
          />
        </button>

        {!isOpen && firstPath && firstItemKey && (
          <div className={`flex w-full flex-col items-start pb-2.5 ${INDENT_CLASSES}`}>
            <div className="flex max-w-full flex-wrap items-baseline gap-x-2">
              <button
                type="button"
                title={firstPath}
                aria-label={firstPath}
                onClick={() => onFileClick(firstItemKey, firstPath)}
                className={`relative z-10 min-w-0 ${FILE_BUTTON_CLASSES}`}
              >
                <span className={`mono text-accent-text ${FILE_NAME_CLASSES}`}>
                  <BreakablePath path={getFileName(firstPath)} />
                </span>
              </button>
              {hiddenCount > 0 && (
                <span className="text-xs text-text-muted">{t("moreFiles", { count: hiddenCount })}</span>
              )}
            </div>
            {missingFile?.itemKey === firstItemKey && (
              // Above the toggle's layer, so a click on the message or its link doesn't open the row.
              <div className="relative z-10">
                <FileNotInDiff url={missingFile.url} />
              </div>
            )}
          </div>
        )}
      </div>

      {isOpen && (
        <div className={`flex flex-col gap-2.5 py-2.5 ${INDENT_CLASSES}`}>
          <p className="m-0 text-[13px] text-text-secondary [overflow-wrap:anywhere]">{risk.explanation}</p>
          <ul className="flex flex-col gap-2">
            {risk.file_refs.map((path) => {
              const itemKey = getRiskFileKey(index, path);

              return (
                // A column, so that a file's button is only as wide as its own text.
                <li key={path} className="flex min-w-0 flex-col items-start">
                  <button
                    type="button"
                    aria-label={path}
                    onClick={() => onFileClick(itemKey, path)}
                    className={FILE_BUTTON_CLASSES}
                  >
                    <SplitPath path={path} nameClassName={FILE_NAME_CLASSES} />
                  </button>
                  {missingFile?.itemKey === itemKey && <FileNotInDiff url={missingFile.url} />}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </li>
  );
}
