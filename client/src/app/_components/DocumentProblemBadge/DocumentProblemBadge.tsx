/* DocumentProblemBadge — why a review can't use a document, as an icon and a word. */
"use client";

import { useTranslations } from "next-intl";
import type { DocumentProblem } from "@devdigest/shared";
import { Badge } from "@devdigest/ui";
import { DOCUMENT_PROBLEM_LABEL_KEYS } from "@/domains/project-context/constants";

interface IDocumentProblemBadgeProps {
  problem: DocumentProblem;
}

export function DocumentProblemBadge({ problem }: IDocumentProblemBadgeProps) {
  const t = useTranslations("context");

  return (
    <Badge color="var(--warn)" bg="var(--warn-bg)" icon="AlertTriangle">
      {t(DOCUMENT_PROBLEM_LABEL_KEYS[problem])}
    </Badge>
  );
}
