/* TraceDocuments — the "Specs read" and "Specs skipped" rows of the run
   configuration: the repository documents that were sent, and those left out. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { BreakablePath } from "@devdigest/ui";
import type { SentDocument, SkippedDocument } from "@devdigest/shared";
import { Row } from "../atoms";

interface ITraceDocumentsProps {
  sent: SentDocument[];
  skipped: SkippedDocument[];
}

function formatOrigin(
  { from_agent: isFromAgent, skills }: SentDocument,
  t: ReturnType<typeof useTranslations>,
): string {
  if (skills.length === 0) {
    return t("trace.documents.fromAgent");
  }

  const values = { count: skills.length, names: skills.join(", ") };

  return isFromAgent ? t("trace.documents.fromAgentAndSkills", values) : t("trace.documents.fromSkills", values);
}

export function TraceDocuments({ sent, skipped }: ITraceDocumentsProps) {
  const t = useTranslations("runs");

  return (
    <>
      <Row label={t("trace.config.specsRead")}>
        {sent.length === 0 ? (
          <span className="text-text-muted">{t("trace.config.none")}</span>
        ) : (
          <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-1 p-0 text-[12px]">
            {sent.map((sentDocument) => {
              return (
                <li key={sentDocument.path} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="mono text-text-secondary">
                    <BreakablePath path={sentDocument.path} />
                  </span>
                  <span className="text-text-muted">
                    {t("trace.documents.tokens", { tokens: sentDocument.tokens.toLocaleString("en-US") })}
                  </span>
                  <span className="text-text-muted">{formatOrigin(sentDocument, t)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Row>

      {skipped.length > 0 && (
        <Row label={t("trace.config.specsSkipped")}>
          <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-1 p-0 text-[12px]">
            {skipped.map((skippedDocument) => {
              return (
                <li key={skippedDocument.path} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="mono text-text-secondary">
                    <BreakablePath path={skippedDocument.path} />
                  </span>
                  <span className="text-text-muted">{t(`trace.documents.reason.${skippedDocument.reason}`)}</span>
                </li>
              );
            })}
          </ul>
        </Row>
      )}
    </>
  );
}
