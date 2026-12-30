/* BriefGaps — what the model didn't get, or not completely, when the brief was generated.
   Closed it names the inputs, open it says why, with the inputs and the documents apart. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { BreakablePath } from "@devdigest/ui";
import type { BriefGap } from "@devdigest/shared";
import { getGapEntry, listGapNames } from "@/domains/brief/utils";
import { CollapsibleBlock } from "../../../../../CollapsibleBlock";

interface IGapGroupProps {
  title: string;
  gaps: BriefGap[];
}

/** One column of the open row: a heading, then a name and its reason per line. */
function GapGroup({ title, gaps }: IGapGroupProps) {
  const t = useTranslations("brief");
  const titleId = React.useId();

  return (
    <div className="min-w-0">
      <p id={titleId} className="m-0 mb-1 text-[11px] font-bold uppercase tracking-wider text-text-muted">
        {title}
      </p>
      <ul aria-labelledby={titleId} className="m-0 list-none p-0">
        {gaps.map((gap) => {
          const { nameKey, reasonKey, values } = getGapEntry(gap);
          const documentPath = gap.input === "document" ? gap.label : null;

          return (
            // One gap per input, and one per document.
            <li
              key={`${gap.input}:${gap.label}`}
              className="flex items-baseline justify-between gap-4 border-b border-border py-1.5 last:border-b-0"
            >
              <span className="min-w-0 text-[13px] text-text-primary [overflow-wrap:anywhere]">
                {documentPath === null ? (
                  t(nameKey, values)
                ) : (
                  <span className="mono">
                    <BreakablePath path={documentPath} />
                  </span>
                )}
              </span>
              <span className="max-w-[55%] shrink-0 text-right text-xs text-text-secondary">{t(reasonKey, values)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface IBriefGapsProps {
  gaps: BriefGap[];
}

export function BriefGaps({ gaps }: IBriefGapsProps) {
  const t = useTranslations("brief");

  if (gaps.length === 0) {
    return null;
  }

  const names = listGapNames(gaps)
    .map(({ key, values }) => t(key, values))
    .join(", ");
  const inputGaps = gaps.filter((gap) => gap.input !== "document");
  const documentGaps = gaps.filter((gap) => gap.input === "document");
  const hasBothGroups = inputGaps.length > 0 && documentGaps.length > 0;

  return (
    <CollapsibleBlock icon="Info" title={t("gaps.summary", { inputs: names })}>
      <div className="px-3 py-3">
        <p className="m-0 mb-2.5 text-[13px] font-semibold text-warn">{t("gaps.title")}</p>
        <div className={`grid gap-x-8 gap-y-3 ${hasBothGroups ? "lg:grid-cols-2" : ""}`}>
          {inputGaps.length > 0 && <GapGroup title={t("gaps.group.inputs")} gaps={inputGaps} />}
          {documentGaps.length > 0 && <GapGroup title={t("gaps.group.documents")} gaps={documentGaps} />}
        </div>
      </div>
    </CollapsibleBlock>
  );
}
