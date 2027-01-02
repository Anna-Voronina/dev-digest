/* RiskAreasCard — the brief's risks, or placeholders while the first one is generated. */
"use client";

import { useTranslations } from "next-intl";
import { Card, SectionLabel, Skeleton } from "@devdigest/ui";
import type { PrBriefRecord } from "@devdigest/shared";
import type { IMissingFile } from "@/domains/brief/types";
import { RiskRow } from "./_components/RiskRow";

interface IRiskAreasCardProps {
  /** Null while the first brief is generated. */
  brief: PrBriefRecord | null;
  missingFile: IMissingFile | null;
  onFileClick: (itemKey: string, path: string) => void;
}

function RiskList({ brief, missingFile, onFileClick }: IRiskAreasCardProps) {
  const t = useTranslations("brief");

  if (!brief) {
    return (
      <div className="flex flex-col gap-2.5">
        <Skeleton height={48} />
        <Skeleton height={48} />
      </div>
    );
  }

  if (brief.risks.length === 0) {
    return (
      <p className="m-0 text-[13px] text-text-secondary">
        {brief.risks_named > 0 ? t("risks.noneValid", { count: brief.risks_named }) : t("noRisks")}
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {brief.risks.map((risk, index) => {
        return (
          // The list of one brief never changes, and a new brief starts with closed rows.
          <RiskRow
            key={`${brief.generated_at}:${index}`}
            risk={risk}
            index={index}
            missingFile={missingFile}
            onFileClick={onFileClick}
          />
        );
      })}
    </ul>
  );
}

export function RiskAreasCard(props: IRiskAreasCardProps) {
  const t = useTranslations("brief");

  return (
    // Fills its grid cell, which can be as high as the Intent card beside it.
    <section aria-label={t("block.risks")} className="flex flex-1 flex-col">
      <Card style={{ flex: 1 }}>
        <SectionLabel icon="AlertTriangle" hasButtonHeight>{t("block.risks")}</SectionLabel>
        <RiskList {...props} />
      </Card>
    </section>
  );
}
