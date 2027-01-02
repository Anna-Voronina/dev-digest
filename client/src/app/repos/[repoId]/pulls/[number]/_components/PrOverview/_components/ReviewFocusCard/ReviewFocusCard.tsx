/* ReviewFocusCard — the lines to read first, in the model's reading order, or
   placeholders while the first brief is generated. */
"use client";

import { useTranslations } from "next-intl";
import { Badge, Card, Icon, SectionLabel, Skeleton } from "@devdigest/ui";
import type { PrBriefRecord, ReviewFocusItem } from "@devdigest/shared";
import { getFocusItemKey } from "@/domains/brief/utils";
import type { IMissingFile } from "@/domains/brief/types";
import { FileNotInDiff } from "../FileNotInDiff";
import { SplitPath } from "../SplitPath";

interface IReviewFocusCardProps {
  /** Null while the first brief is generated. */
  brief: PrBriefRecord | null;
  missingFile: IMissingFile | null;
  onItemClick: (itemKey: string, item: ReviewFocusItem) => void;
}

function FocusList({ brief, missingFile, onItemClick }: IReviewFocusCardProps) {
  const t = useTranslations("brief.focus");

  if (!brief) {
    return (
      <div className="flex flex-col gap-2.5">
        <Skeleton height={18} />
        <Skeleton height={18} />
        <Skeleton height={18} />
      </div>
    );
  }

  if (brief.review_focus.length === 0) {
    return (
      <p className="m-0 text-[13px] text-text-secondary">
        {brief.review_focus_named > 0 ? t("noneValid", { count: brief.review_focus_named }) : t("none")}
      </p>
    );
  }

  return (
    <ol className="flex flex-col gap-0.5">
      {brief.review_focus.map((item, index) => {
        const itemKey = getFocusItemKey(index);

        return (
          // The list of one brief never changes.
          <li key={`${brief.generated_at}:${index}`}>
            {/* `relative` keeps the screen-reader text inside the item. */}
            <button
              type="button"
              onClick={() => onItemClick(itemKey, item)}
              className="group relative flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left text-[13px] hover:bg-bg-hover"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {/* Read as one path with its line, not as a name and then a folder. */}
                <span className="sr-only">{`${item.file}:${item.line}`} </span>
                <span aria-hidden="true" className="block">
                  <SplitPath
                    path={item.file}
                    line={item.line}
                    nameClassName="font-semibold underline-offset-4 group-hover:underline group-focus-visible:underline"
                  />
                </span>
                <span className="block text-text-secondary">{item.reason}</span>
              </span>
              <Icon.ArrowRight
                size={14}
                aria-hidden="true"
                className="shrink-0 text-text-muted group-hover:text-accent-text group-focus-visible:text-accent-text"
              />
            </button>
            {missingFile?.itemKey === itemKey && (
              // As far in as the item's text.
              <div className="px-2.5 pb-1">
                <FileNotInDiff url={missingFile.url} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function ReviewFocusCard(props: IReviewFocusCardProps) {
  const t = useTranslations("brief.focus");
  const { brief } = props;

  return (
    <section aria-label={t("title")}>
      <Card>
        <SectionLabel icon="ListChecks" iconColor="var(--accent)">
          {t("title")}
          {brief && (
            <Badge color="var(--accent-text)" bg="var(--accent-bg)" style={{ marginLeft: 8 }}>
              {brief.review_focus.length}
            </Badge>
          )}
        </SectionLabel>
        <FocusList {...props} />
      </Card>
    </section>
  );
}
