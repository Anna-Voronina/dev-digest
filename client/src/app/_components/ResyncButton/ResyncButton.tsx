/* ResyncButton — re-syncs the repository's local copy. Every button of the same
   repository shows the same run. */
"use client";

import { useTranslations } from "next-intl";
import { Button, Icon } from "@devdigest/ui";
import { LoadingButton } from "@/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/_components/LoadingButton";
import { useInvalidateBlastRadius } from "@/domains/blast/queries";
import { useResyncDocuments } from "@/domains/project-context/mutations";
import { RebuildFailedError, RebuildTimeoutError } from "@/lib/hooks/repo-intel";
import { SILENT_RELOAD_OPTIONS } from "@/lib/mutation-errors";

interface IResyncButtonProps {
  repoId: string;
  /** Only the icon. The place that shows it says "Re-syncing…" itself. */
  isIconOnly?: boolean;
}

export function ResyncButton({ repoId, isIconOnly = false }: IResyncButtonProps) {
  const t = useTranslations("context");
  const reloadMaps = useInvalidateBlastRadius();

  // A re-sync rebuilds the index too, so the Blast Radius maps reload by the same rule as
  // after "Rebuild index": a failed download changes nothing.
  const reloadMapsAfterResync = async (error: Error | null) => {
    if (error instanceof RebuildTimeoutError) {
      await reloadMaps(SILENT_RELOAD_OPTIONS);
      return;
    }

    if (error === null || (error instanceof RebuildFailedError && error.reason === "index_build_failed")) {
      await reloadMaps();
    }
  };
  const { resync, isResyncing } = useResyncDocuments(repoId, { onEnded: reloadMapsAfterResync });

  if (isIconOnly) {
    return (
      <LoadingButton
        kind="tertiary"
        isLoading={isResyncing}
        onClick={resync}
        label={t("resync.button")}
        tooltip={t("resync.button")}
      />
    );
  }

  return (
    <span className="relative inline-flex">
      <Button kind="secondary" size="sm" disabled={isResyncing} onClick={resync}>
        {/* Both states share one place, so the button is as wide as the longer one in both. */}
        <span className="grid">
          <span
            aria-hidden={isResyncing}
            className={`col-start-1 row-start-1 flex items-center justify-center gap-2 ${isResyncing ? "invisible" : ""}`}
          >
            <Icon.RefreshCw size={14} />
            {t("resync.button")}
          </span>
          <span
            aria-hidden={!isResyncing}
            className={`col-start-1 row-start-1 flex items-center justify-center gap-2 ${isResyncing ? "" : "invisible"}`}
          >
            <Icon.RefreshCw size={14} className="animate-spin" />
            {t("resync.running")}
          </span>
        </span>
      </Button>
      <span role="status" className="sr-only">
        {isResyncing ? t("resync.running") : ""}
      </span>
    </span>
  );
}
