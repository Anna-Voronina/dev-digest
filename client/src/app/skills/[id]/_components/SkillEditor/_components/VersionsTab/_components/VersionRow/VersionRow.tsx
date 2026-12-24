/* VersionRow — one version in the history: number, note (or how many lines
   changed, when there is none), date, and either the Current badge or the Diff
   and Restore buttons. */
"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Badge, Button } from "@devdigest/ui";
import type { SkillVersionSummary } from "@devdigest/shared";

const FIRST_VERSION = 1;

interface IVersionRowProps {
  version: SkillVersionSummary;
  /** A restore is running, from this row or another one. */
  isRestoring: boolean;
  onDiff: (version: number) => void;
  onRestore: (version: number) => void;
}

export function VersionRow({ version, isRestoring, onDiff, onRestore }: IVersionRowProps) {
  const t = useTranslations("skills");
  const format = useFormatter();

  const getFallbackNote = (): string => {
    if (version.version === FIRST_VERSION) {
      return t("versions.initialNote");
    }

    const hasSameLines = version.line_changes?.additions === 0 && version.line_changes.deletions === 0;

    if (hasSameLines) {
      return t("versions.endLineBreak");
    }

    if (version.line_changes) {
      return t("versions.lineChanges", version.line_changes);
    }

    return t("versions.noNote");
  };

  const savedAt = format.dateTime(new Date(version.created_at), { dateStyle: "medium", timeStyle: "short" });
  const isSameAsCurrent = version.matches_current && !version.is_current;

  const handleDiff = () => {
    onDiff(version.version);
  };

  const handleRestore = () => {
    onRestore(version.version);
  };

  return (
    <li
      aria-current={version.is_current ? "true" : undefined}
      className={`flex items-center gap-3 rounded-lg border bg-bg-elevated px-3.5 py-3 ${
        version.is_current ? "border-border-strong" : "border-border"
      }`}
    >
      <span
        className={`mono shrink-0 rounded-md px-[9px] py-[3px] text-[12.5px] font-bold ${
          version.is_current ? "bg-accent-bg text-accent-text" : "bg-bg-hover text-text-secondary"
        }`}
      >
        {t("detail.version", { version: version.version })}
      </span>
      <div className="min-w-0 flex-1">
        <div className={`break-words text-[13px] font-medium ${version.note ? "" : "text-text-muted"}`}>
          {version.note ?? getFallbackNote()}
        </div>
        <div className="mt-0.5 text-[11.5px] text-text-muted">
          <time dateTime={version.created_at}>{savedAt}</time>
          {isSameAsCurrent && ` · ${t("versions.sameAsCurrent")}`}
        </div>
      </div>
      {version.is_current ? (
        <Badge color="var(--ok)" bg="var(--ok-bg)" dot>
          {t("versions.current")}
        </Badge>
      ) : (
        <div className="flex shrink-0 gap-1.5">
          <Button
            kind="ghost"
            size="sm"
            icon="Eye"
            onClick={handleDiff}
            aria-label={t("versions.diffLabel", { version: version.version })}
          >
            {t("versions.diff")}
          </Button>
          <Button
            kind="secondary"
            size="sm"
            icon="History"
            onClick={handleRestore}
            disabled={isRestoring || isSameAsCurrent}
            aria-label={t("versions.restoreLabel", { version: version.version })}
          >
            {t("versions.restore")}
          </Button>
        </div>
      )}
    </li>
  );
}
