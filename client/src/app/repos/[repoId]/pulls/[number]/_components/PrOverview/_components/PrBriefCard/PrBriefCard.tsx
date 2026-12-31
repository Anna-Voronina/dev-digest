/* PrBriefCard — what the PR does and why, under the verdict of its newest review, with
   the cost of the brief and what the model didn't get. A saved brief stays on screen
   while a new one is generated or after that failed. */
"use client";

import { useTranslations } from "next-intl";
import { Alert, Button, Card, CardEmptyState, LoadingButton, SectionLabel, Skeleton } from "@devdigest/ui";
import type { PrBriefRecord } from "@devdigest/shared";
import { usePrIntent } from "@/domains/intent/queries";
import { countBlockers, findNewestReview } from "@/domains/reviews/utils";
import { usePrReviews } from "@/lib/hooks/reviews";
import { VerdictBanner } from "../../../VerdictBanner";
import { BriefCost } from "./_components/BriefCost";
import { BriefGaps } from "./_components/BriefGaps";

interface IBriefSummaryProps {
  prId: string | null;
  brief: PrBriefRecord;
}

/** The summary under the verdict of the PR's newest review, with the brief's cost on the right. */
function BriefSummary({ prId, brief }: IBriefSummaryProps) {
  const { data: reviews } = usePrReviews(prId);
  const newestReview = findNewestReview(reviews ?? []);
  const cost = (
    <BriefCost
      costUsd={brief.cost_usd}
      tokensIn={brief.tokens_in}
      tokensOut={brief.tokens_out}
      hasLine={newestReview?.score != null}
    />
  );

  if (!newestReview) {
    return (
      <div className="flex items-start gap-[18px]">
        <p className="m-0 min-w-0 flex-1 text-sm text-text-secondary [overflow-wrap:anywhere]">{brief.summary}</p>
        {cost}
      </div>
    );
  }

  return (
    // With the brief's summary instead of the review's, and without its run: that cost isn't the brief's.
    <VerdictBanner
      isPlain
      verdict={newestReview.verdict}
      summary={brief.summary}
      score={newestReview.score}
      findingsCount={newestReview.findings.length}
      blockers={countBlockers(newestReview.findings)}
      agentName={newestReview.agent_name}
      scoreFooter={cost}
    />
  );
}

interface IPrBriefCardProps {
  prId: string | null;
  brief: PrBriefRecord | null;
  isOutdated: boolean;
  /** Whether the saved state has arrived, with or without a brief. */
  isLoaded: boolean;
  /** Why the saved state couldn't be loaded; it stays while a retry runs. */
  loadError: Error | null;
  isReloading: boolean;
  onReload: () => void;
  isGenerating: boolean;
  /** Why the generation started on this page failed. */
  generationError: Error | null;
  onGenerate: () => void;
}

type NoBriefContentPropsType = Pick<
  IPrBriefCardProps,
  "isLoaded" | "loadError" | "isReloading" | "onReload" | "isGenerating" | "onGenerate"
> & { hasNoIntent: boolean };

/** The card without a brief: the first generation, the load and its failure, or the empty state. */
function NoBriefContent({
  hasNoIntent,
  isLoaded,
  loadError,
  isReloading,
  onReload,
  isGenerating,
  onGenerate,
}: NoBriefContentPropsType) {
  const t = useTranslations("brief.card");
  const placeholder = (
    <div className="flex w-full flex-col gap-2.5">
      <Skeleton height={18} />
      <Skeleton height={54} />
    </div>
  );

  if (isGenerating) {
    return (
      <div className="flex flex-col items-start gap-2.5">
        <Button type="button" kind="primary" size="sm" loading>
          {t("generating")}
        </Button>
        <p className="m-0 text-[13px] text-text-secondary">{t("takesLong")}</p>
        {placeholder}
      </div>
    );
  }

  if (!isLoaded && loadError) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="m-0 text-[13px] text-crit">
          {t("loadError")}
        </p>
        <LoadingButton kind="secondary" isLoading={isReloading} onClick={onReload}>
          {t("tryAgain")}
        </LoadingButton>
      </div>
    );
  }

  if (!isLoaded) {
    return placeholder;
  }

  return (
    <CardEmptyState
      icon="FileText"
      title={t("emptyTitle")}
      description={t("emptyBody")}
      action={
        <div className="flex flex-col items-center gap-2">
          <Button type="button" kind="primary" size="sm" icon="Sparkles" onClick={onGenerate}>
            {t("generate")}
          </Button>
          {hasNoIntent && <span className="text-xs text-text-muted">{t("intentHint")}</span>}
        </div>
      }
    />
  );
}

export function PrBriefCard({
  prId,
  brief,
  isOutdated,
  isLoaded,
  loadError,
  isReloading,
  onReload,
  isGenerating,
  generationError,
  onGenerate,
}: IPrBriefCardProps) {
  const t = useTranslations("brief");
  const { data: intentState } = usePrIntent(prId);

  return (
    <section aria-label={t("block.brief")}>
      <Card>
        <SectionLabel
          icon="FileText"
          right={
            // `relative` keeps the screen-reader text inside the title row.
            <div className="relative flex items-center gap-2">
              {/* Always in the card, so screen readers announce the text when a generation
                  starts. A first generation shows the same text on its button. */}
              <p role="status" className={isGenerating && brief ? "m-0 text-xs text-text-secondary" : "sr-only"}>
                {isGenerating && t(brief ? "card.updating" : "card.generating")}
              </p>
              {brief && (
                <Button
                  type="button"
                  kind="tertiary"
                  size="sm"
                  icon="RefreshCw"
                  aria-label={t(isGenerating ? "card.updating" : "card.refresh")}
                  title={t(isGenerating ? "card.updating" : "card.refresh")}
                  loading={isGenerating}
                  onClick={onGenerate}
                />
              )}
            </div>
          }
        >
          {t("block.brief")}
        </SectionLabel>

        {generationError && !isGenerating && (
          <div className="mb-3 [overflow-wrap:anywhere]">
            <Alert variant="error">{t("card.generationFailed", { message: generationError.message })}</Alert>
          </div>
        )}

        {brief && isOutdated && (
          <div className="mb-3">
            <Alert variant="warning">{t("card.outdated")}</Alert>
          </div>
        )}

        {brief ? (
          <div className="flex flex-col gap-3">
            <BriefSummary prId={prId} brief={brief} />
            {/* Keyed, so the row of a new brief starts closed. */}
            <BriefGaps key={brief.generated_at} gaps={brief.gaps} />
          </div>
        ) : (
          <NoBriefContent
            // Only once the intent has loaded and there is none.
            hasNoIntent={intentState?.intent === null}
            isLoaded={isLoaded}
            loadError={loadError}
            isReloading={isReloading}
            onReload={onReload}
            isGenerating={isGenerating}
            onGenerate={onGenerate}
          />
        )}
      </Card>
    </section>
  );
}
