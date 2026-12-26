import { useTranslations } from "next-intl";
import type { PrIntentRecord } from "@devdigest/shared";
import type { LowConfidenceReasonType } from "@/domains/intent/types";
import { getLowConfidenceReason } from "@/domains/intent/utils";
import { ScopeList } from "../ScopeList";
import { SourceList } from "../SourceList";

const LOW_CONFIDENCE_KEYS: Record<LowConfidenceReasonType, string> = {
  no_sources: "lowConfidenceNote.noSources",
  empty_scope: "lowConfidenceNote.emptyScope",
  model_unsure: "lowConfidenceNote.modelUnsure",
};

export function IntentContent({ intent }: { intent: PrIntentRecord }) {
  const t = useTranslations("brief.intentCard");
  const usedSources = intent.sources.filter((source) => {
    return source.status !== "missing";
  });
  const missingSources = intent.sources.filter((source) => {
    return source.status === "missing";
  });

  return (
    <>
      <p className="m-0 mb-4 text-sm italic text-text-primary [overflow-wrap:anywhere]">
        <q>{intent.summary}</q>
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <ScopeList title={t("inScope")} items={intent.in_scope} isInScope />
        <ScopeList title={t("outOfScope")} items={intent.out_of_scope} isInScope={false} />
      </div>
      {intent.confidence === "low" && (
        <p className="m-0 mt-4 text-[13px] text-warn">{t(LOW_CONFIDENCE_KEYS[getLowConfidenceReason(intent)])}</p>
      )}
      <div className="mt-4 grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
        {usedSources.length > 0 && <SourceList title={t("sources")} icon="Info" sources={usedSources} />}
        {missingSources.length > 0 && (
          <SourceList title={t("missingContext")} icon="CircleHelp" sources={missingSources} />
        )}
      </div>
    </>
  );
}
