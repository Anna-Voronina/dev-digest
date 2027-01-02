/* VerdictBanner — ported from findings.jsx.
   request_changes / approve / comment + summary + finding/blocker counts + score.
   A missing verdict or score is left out. `isPlain` drops the box, inside a card. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, Badge, CircularScore } from "@devdigest/ui";
import type { Verdict } from "@devdigest/shared";
import { RunCostBadge } from "@/components/run-cost-badge";
import { VERDICT_META } from "./constants";
import { s } from "./styles";

export function VerdictBanner({
  verdict,
  summary,
  score,
  findingsCount,
  blockers,
  agentName,
  run,
  isPlain,
  scoreFooter,
}: {
  verdict: Verdict | null;
  summary: string | null;
  score: number | null;
  findingsCount: number;
  blockers: number;
  agentName?: string | null;
  /** Cost + tokens of the run that produced this review; row omitted when absent. */
  run?: { costUsd: number | null; tokensIn: number | null; tokensOut: number | null } | null;
  /** Without the border, background and padding, and with a smaller verdict. */
  isPlain?: boolean;
  /** Stands under the score, or in its place without one. */
  scoreFooter?: React.ReactNode;
}) {
  const t = useTranslations("prReview");
  const meta = verdict ? (VERDICT_META[verdict] ?? VERDICT_META.comment) : null;
  const VIcon = meta ? Icon[meta.icon] : null;
  return (
    <div style={isPlain ? s.plain : s.wrap}>
      {meta && VIcon && (
        <div style={s.iconBox(meta.bg, meta.c)}>
          <VIcon size={22} />
        </div>
      )}
      <div style={s.main}>
        <div style={s.titleRow}>
          {meta && <span style={s.label(meta.c, isPlain)}>{t(`verdict.${meta.labelKey}`)}</span>}
          <Badge color="var(--text-secondary)">
            {t("verdict.findingsCount", { count: findingsCount })}
            {blockers > 0 ? t("verdict.blockers", { count: blockers }) : ""}
          </Badge>
          {agentName && (
            <Badge color="var(--accent-text)" bg="var(--accent-bg)" icon="Cpu">
              {agentName}
            </Badge>
          )}
        </div>
        {summary && <p style={isPlain ? s.plainSummary : s.summary}>{summary}</p>}
        {run && (
          <div style={s.costRow}>
            <span>{t("verdict.cost")}</span>
            <RunCostBadge variant="detailed" costUsd={run.costUsd} tokensIn={run.tokensIn} tokensOut={run.tokensOut} />
          </div>
        )}
      </div>
      {(score != null || scoreFooter) && (
        <div style={s.scoreCol}>
          {score != null && (
            <>
              <CircularScore score={score} size={52} stroke={5} />
              <span style={s.scoreLabel}>{t("verdict.prScore")}</span>
            </>
          )}
          {scoreFooter}
        </div>
      )}
    </div>
  );
}
