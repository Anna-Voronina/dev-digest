/* IntentCard — why the PR was opened and what is in and out of its scope,
   with the sources it is based on. The saved intent stays on screen while a
   new one is prepared or after a generation failed. */
"use client";

import { useTranslations } from "next-intl";
import { Alert, Badge, Button, Card, CardEmptyState, ErrorState, SectionLabel, Skeleton } from "@devdigest/ui";
import type { IntentConfidence } from "@devdigest/shared";
import { useGeneratePrIntent, useIsGeneratingPrIntent, useLastPrIntentError } from "@/domains/intent/mutations";
import { usePrIntent } from "@/domains/intent/queries";
import { useInvalidatePullDetail } from "@/lib/hooks/core";
import { IntentContent } from "./_components/IntentContent";

const CONFIDENCE_COLORS: Record<IntentConfidence, { color: string; bg: string }> = {
  high: { color: "var(--ok)", bg: "var(--ok-bg)" },
  medium: { color: "var(--accent-text)", bg: "var(--accent-bg)" },
  low: { color: "var(--warn)", bg: "var(--warn-bg)" },
};

const CONFIDENCE_KEYS: Record<IntentConfidence, string> = {
  high: "confidence.high",
  medium: "confidence.medium",
  low: "confidence.low",
};

interface IIntentCardProps {
  prId: string | null;
}

export function IntentCard({ prId }: IIntentCardProps) {
  const t = useTranslations("brief");
  const { data: state, isError, refetch } = usePrIntent(prId);
  const invalidatePullDetail = useInvalidatePullDetail(prId);
  const generate = useGeneratePrIntent(prId, {
    // The server refreshed the PR too, so its description may have changed.
    onGenerated: () => {
      void invalidatePullDetail();
    },
  });
  const isGeneratingHere = useIsGeneratingPrIntent(prId);
  const intent = state?.intent ?? null;
  const generationError = useLastPrIntentError(prId, intent?.generated_at ?? null);
  const isUpdating = isGeneratingHere || Boolean(state?.is_generating);
  const hasNoIntent = Boolean(state) && !intent;

  const handleGenerate = () => {
    generate();
  };

  const handleRetry = () => {
    void refetch();
  };

  return (
    // Fills its grid cell, which can be as high as the Risk areas card beside it.
    <section aria-label={t("block.intent")} className="flex flex-1 flex-col">
      <Card style={{ flex: 1 }}>
        <SectionLabel
          icon="Target"
          hasButtonHeight
          right={
            // `relative` keeps the screen-reader text inside the title row.
            <div className="relative flex items-center gap-2">
              {intent && (
                <Badge
                  color={CONFIDENCE_COLORS[intent.confidence].color}
                  bg={CONFIDENCE_COLORS[intent.confidence].bg}
                >
                  {t(`intentCard.${CONFIDENCE_KEYS[intent.confidence]}`)}
                </Badge>
              )}
              {/* Always in the card, so screen readers announce the text when an update starts.
                  Without an intent, the empty state shows the same text. */}
              <p role="status" className={isUpdating && !hasNoIntent ? "m-0 text-xs text-text-secondary" : "sr-only"}>
                {isUpdating && t(hasNoIntent ? "intentCard.generating" : "intentCard.updating")}
              </p>
              {intent && (
                <Button
                  kind="tertiary"
                  size="sm"
                  icon="RefreshCw"
                  aria-label={t("intentCard.regenerate")}
                  title={t("intentCard.regenerate")}
                  loading={isUpdating}
                  onClick={handleGenerate}
                />
              )}
            </div>
          }
        >
          {t("block.intent")}
        </SectionLabel>

        {generationError && !isUpdating && (
          <p role="alert" className="m-0 mb-3 rounded-md bg-crit-bg px-3 py-2 text-[13px] text-crit [overflow-wrap:anywhere]">
            {t("intentCard.generationFailed", { message: generationError.message })}
          </p>
        )}

        {state?.is_outdated && (
          <div className="mb-3">
            <Alert variant="warning">{t("intentCard.outdated")}</Alert>
          </div>
        )}

        {!state && !isError && (
          <div className="flex flex-col gap-2.5">
            <Skeleton height={18} />
            <Skeleton height={72} />
          </div>
        )}

        {!state && isError && <ErrorState title={t("intentCard.loadError")} onRetry={handleRetry} />}

        {hasNoIntent && (
          <CardEmptyState
            icon="Target"
            title={isUpdating ? t("intentCard.generating") : t("intentCard.notGeneratedTitle")}
            description={isUpdating ? t("intentCard.generatingBody") : t("intentCard.notGeneratedBody")}
            action={
              <Button kind="primary" size="sm" icon="Sparkles" loading={isUpdating} onClick={handleGenerate}>
                {t("intentCard.generate")}
              </Button>
            }
          />
        )}

        {intent && <IntentContent intent={intent} />}
      </Card>
    </section>
  );
}
