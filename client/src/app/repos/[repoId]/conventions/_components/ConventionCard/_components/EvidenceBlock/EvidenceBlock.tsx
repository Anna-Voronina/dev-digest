/* EvidenceBlock — where a convention was found (file:lines) and the code
   itself, with a GitHub link to those lines at the scanned commit and a copy button. Long lines scroll sideways; a snippet over 10
   lines is cut, with a button to show all of it. Copy always copies all. */
"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { ConventionCandidate } from "@devdigest/shared";
import { formatEvidenceLocation, getSnippetPreview } from "@/domains/conventions/utils";
import { githubBlobUrl } from "@/lib/github-urls";

const COPIED_FEEDBACK_MS = 1200;

interface IEvidenceBlockProps {
  convention: ConventionCandidate;
  /** `owner/repo`; without it, or without the scanned commit, no GitHub link is shown. */
  repoFullName?: string;
}

export function EvidenceBlock({ convention, repoFullName }: IEvidenceBlockProps) {
  const t = useTranslations("conventions");
  const codeId = useId();
  const [isCopied, setIsCopied] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const location = formatEvidenceLocation(convention);
  const { previewText, totalLines, isTruncated } = getSnippetPreview(convention.evidence_snippet);
  const isShowingAll = !isTruncated || isExpanded;
  const copyLabel = isCopied ? t("card.copied") : t("card.copy");
  // Pinned to the commit that was scanned, so the lines still match after new commits.
  const githubUrl =
    repoFullName && convention.evidence_commit_sha
      ? githubBlobUrl(
          repoFullName,
          convention.evidence_commit_sha,
          convention.evidence_path,
          convention.evidence_start_line,
          convention.evidence_end_line,
        )
      : null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(convention.evidence_snippet);
    } catch {
      // The browser refused access to the clipboard: leave the button as it is.
      return;
    }

    setIsCopied(true);
    // A second copy restarts the feedback instead of being cut short by the first timer.
    clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      setIsCopied(false);
    }, COPIED_FEEDBACK_MS);
  };

  // A re-scan can remove the card while "Copied" is showing.
  useEffect(() => {
    return () => {
      clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const handleToggleExpanded = () => {
    setIsExpanded(!isExpanded);
  };

  return (
    <div className="mt-2.5 overflow-hidden rounded-[7px] border border-border">
      <div className="flex items-center justify-between gap-2 border-b border-border bg-bg-surface px-2.5 py-[5px]">
        <span className="mono min-w-0 break-all text-[13px] text-text-secondary">{location}</span>
        {githubUrl && (
          <a
            href={githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={t("card.openOnGitHub", { location })}
            aria-label={t("card.openOnGitHub", { location })}
            className="ml-auto grid size-6 shrink-0 place-items-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text-primary"
          >
            <Icon.ExternalLink size={12} />
          </a>
        )}
        <button
          type="button"
          title={copyLabel}
          aria-label={copyLabel}
          onClick={handleCopy}
          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text-primary"
        >
          {isCopied ? <Icon.Check size={12} /> : <Icon.Copy size={12} />}
        </button>
      </div>
      {/* Focusable, so the keyboard can scroll long lines. */}
      <pre
        id={codeId}
        tabIndex={0}
        role="region"
        aria-label={t("card.evidence", { location })}
        className="mono m-0 overflow-x-auto bg-code-bg px-3 py-2.5 text-[11.5px] leading-[1.55] text-text-primary"
      >
        {isShowingAll ? convention.evidence_snippet : previewText}
      </pre>
      {isTruncated && (
        <div className="flex items-center gap-2.5 border-t border-border bg-bg-surface px-2.5 py-1 text-xs text-text-muted">
          <span>
            {isExpanded ? t("card.allLines", { total: totalLines }) : t("card.someLines", { shown: previewText.split("\n").length, total: totalLines })}
          </span>
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-controls={codeId}
            onClick={handleToggleExpanded}
            className="ml-auto cursor-pointer rounded-[5px] px-1.5 py-[3px] text-xs font-medium text-accent-text hover:bg-bg-hover"
          >
            {isExpanded ? t("card.showLess") : t("card.showAllLines", { total: totalLines })}
          </button>
        </div>
      )}
    </div>
  );
}
