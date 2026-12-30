/* PriorPullRow — one prior PR as a step of the timeline: its number and title,
   its author and merge date, and the files it shares with this PR. */
"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Avatar } from "@devdigest/ui";
import type { PrHistoryItem } from "@devdigest/shared";
import { githubPrUrl } from "@/lib/github-urls";
import { ExpandableList } from "../../../ExpandableList";

/**
 * With `!`, because the global `a` rule removes the underline and wins over a class.
 * The focus frame has an offset too, so it doesn't cover the underline.
 */
const LINK_CLASS =
  "group/link rounded-sm decoration-accent-text! underline-offset-4 hover:underline! focus-visible:underline! focus-visible:outline-offset-4";

/** The files shown before the rest is asked for. */
const COLLAPSED_FILE_COUNT = 3;

interface IPriorPullRowProps {
  priorPull: PrHistoryItem;
  /** "owner/repo"; null until the repo is loaded. */
  repoFullName: string | null;
}

export function PriorPullRow({ priorPull, repoFullName }: IPriorPullRowProps) {
  const t = useTranslations("blast");
  const format = useFormatter();

  const { pr_number: prNumber, title, author, merged_at: mergedAt, files_overlap: files } = priorPull;
  const mergedOn = format.dateTime(new Date(mergedAt), { dateStyle: "medium" });
  // The title is a stranger's text: plain, and isolated so it can't reorder the number.
  const label = (
    <>
      <span className="mono text-xs text-accent-text">#{prNumber}</span>{" "}
      <bdi className="text-[13px] font-semibold text-text-primary transition-colors group-hover/link:text-accent-text group-focus-visible/link:text-accent-text">{title}</bdi>
    </>
  );

  return (
    <li className="group flex gap-3 border-b border-border px-3.5 py-2.5 last:border-b-0">
      <div aria-hidden="true" className="flex shrink-0 flex-col items-center pt-[7px]">
        <span className="size-2 rounded-full bg-text-muted" />
        <span className="mt-0.5 w-px flex-1 bg-border group-last:hidden" />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5 [overflow-wrap:anywhere]">
        <div>
          {repoFullName ? (
            <a
              href={githubPrUrl(repoFullName, prNumber)}
              target="_blank"
              rel="noopener noreferrer"
              className={LINK_CLASS}
            >
              {label}
            </a>
          ) : (
            label
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 text-xs text-text-muted">
          {/* The initials only repeat the name. */}
          <span aria-hidden="true" className="inline-flex">
            <Avatar name={author} size={15} />
          </span>
          <span>{author}</span>
          <span aria-hidden="true">·</span>
          <span>{t("history.merged", { date: mergedOn })}</span>
        </div>

        <ExpandableList
          limit={COLLAPSED_FILE_COUNT}
          label={t("history.sharedFiles")}
          className="m-0 flex list-none flex-col gap-0.5 p-0"
        >
          {files.map((path) => {
            return (
              <li key={path} className="mono text-xs text-text-secondary">
                {path}
              </li>
            );
          })}
        </ExpandableList>
      </div>
    </li>
  );
}
