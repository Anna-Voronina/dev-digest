"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { EmptyState, SectionLabel } from "@devdigest/ui";
import { s } from "./styles";

interface OverviewTabProps {
  prBody: string | null | undefined;
}

export function OverviewTab({ prBody }: OverviewTabProps) {
  const t = useTranslations("prReview");

  if (!prBody?.trim()) {
    return (
      <EmptyState
        icon="MessageSquare"
        title={t("overview.noDescriptionTitle")}
        body={t("overview.noDescriptionBody")}
      />
    );
  }

  return (
    <section>
      <SectionLabel icon="MessageSquare">{t("overview.description")}</SectionLabel>
      <div style={s.descriptionBox}>{prBody}</div>
    </section>
  );
}
