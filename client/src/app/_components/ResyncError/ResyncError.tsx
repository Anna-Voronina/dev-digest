/* ResyncError — what went wrong with the repository's latest re-sync, if anything. */
"use client";

import { useTranslations } from "next-intl";
import { useResyncDocuments } from "@/domains/project-context/mutations";
import { RebuildTimeoutError } from "@/lib/hooks/repo-intel";

interface IResyncErrorProps {
  repoId: string;
}

export function ResyncError({ repoId }: IResyncErrorProps) {
  const t = useTranslations("context");
  const { isResyncing, error } = useResyncDocuments(repoId);

  if (isResyncing || !error) {
    return null;
  }

  // A re-sync that is only slow hasn't failed, so it isn't announced or shown as a failure.
  if (error instanceof RebuildTimeoutError) {
    return (
      <p role="status" className="text-[12.5px] text-warn">
        {t("resync.timedOut")}
      </p>
    );
  }

  return (
    <p role="alert" className="text-[12.5px] text-crit">
      {t("resync.failed")}
    </p>
  );
}
