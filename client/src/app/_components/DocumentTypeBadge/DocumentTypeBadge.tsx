/* DocumentTypeBadge — the colored type label of a repository document. Used on the
   Project Context page and in the Context tabs. */
"use client";

import { useTranslations } from "next-intl";
import type { DocumentType } from "@devdigest/shared";
import { DOCUMENT_TYPE_COLORS, DOCUMENT_TYPE_LABEL_KEYS } from "@/domains/project-context/constants";

interface IDocumentTypeBadgeProps {
  type: DocumentType;
}

export function DocumentTypeBadge({ type }: IDocumentTypeBadgeProps) {
  const t = useTranslations("context");
  const color = DOCUMENT_TYPE_COLORS[type];

  return (
    <span
      className="inline-flex shrink-0 items-center rounded px-[7px] py-px text-[10.5px] font-semibold"
      style={{ color, backgroundColor: `color-mix(in srgb, ${color} 10%, transparent)` }}
    >
      {t(DOCUMENT_TYPE_LABEL_KEYS[type])}
    </span>
  );
}
