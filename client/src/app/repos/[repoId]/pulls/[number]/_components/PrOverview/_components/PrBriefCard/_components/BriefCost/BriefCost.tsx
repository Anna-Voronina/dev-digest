/* BriefCost — what the call that produced the brief cost, and its tokens. */
"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import { formatTokenFlow, formatUsd } from "@/lib/format-cost";

interface IBriefCostProps {
  costUsd: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  /** A line above, which separates the cost from the score. */
  hasLine?: boolean;
}

export function BriefCost({ costUsd, tokensIn, tokensOut, hasLine }: IBriefCostProps) {
  const t = useTranslations("brief.card");
  const tokens = formatTokenFlow(tokensIn, tokensOut);

  return (
    <div
      className={`flex shrink-0 flex-col items-center gap-1 self-stretch whitespace-nowrap ${
        hasLine ? "mt-1.5 border-t border-border pt-2" : ""
      }`}
    >
      <span className="text-[11px] tracking-wide text-text-muted">{t("cost")}</span>
      <span className="mono tnum flex items-center justify-center gap-1.5 text-xs text-text-muted">
        {/* An unknown cost is a dash alone, as for agent runs. */}
        {costUsd !== null && <Icon.DollarSign size={12} aria-hidden="true" />}
        <span className="font-semibold text-text-primary">{formatUsd(costUsd)}</span>
        {tokens && <span>{tokens}</span>}
      </span>
    </div>
  );
}
