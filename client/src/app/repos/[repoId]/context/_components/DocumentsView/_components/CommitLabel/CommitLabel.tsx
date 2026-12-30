/* CommitLabel — which commit the local copy, and so every document, comes from. */
"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";

const SHORT_SHA_LENGTH = 7;

interface ICommitLabelProps {
  /** Null when it can't be read. */
  commit: string | null;
}

export function CommitLabel({ commit }: ICommitLabelProps) {
  const t = useTranslations("context");

  return (
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
      <Icon.GitCommit size={13} className="shrink-0" />
      {commit ? t("page.commit", { sha: commit.slice(0, SHORT_SHA_LENGTH) }) : t("page.unknownCommit")}
    </p>
  );
}
