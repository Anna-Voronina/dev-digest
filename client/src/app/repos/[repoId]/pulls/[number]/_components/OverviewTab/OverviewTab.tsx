"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Card, CardEmptyState, SectionLabel } from "@devdigest/ui";
import { s } from "./styles";

interface OverviewTabProps {
  prBody: string | null | undefined;
}

export function OverviewTab({ prBody }: OverviewTabProps) {
  const t = useTranslations("prReview");

  return (
    <section>
      <Card>
        <SectionLabel icon="MessageSquare">{t("overview.description")}</SectionLabel>
        {prBody?.trim() ? (
          <div style={s.description}>{prBody}</div>
        ) : (
          <CardEmptyState
            icon="MessageSquare"
            title={t("overview.noDescriptionTitle")}
            description={t("overview.noDescriptionBody")}
          />
        )}
      </Card>
    </section>
  );
}
