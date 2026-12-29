/* IndexAlerts — why the map may be incomplete, and why a rebuild didn't work.
   Renders nothing when there is neither. */
"use client";

import type { RefObject } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@devdigest/ui";
import type { BlastRadiusResponse } from "@devdigest/shared";
import { BLAST_REASON_KEYS, REBUILD_FAILURE_KEYS } from "@/domains/blast/constants";
import type { IRebuildAlertKeys } from "@/domains/blast/types";
import { checkCanRebuildHelp, checkIsMapIncomplete } from "@/domains/blast/utils";
import { RebuildFailedError, RebuildTimeoutError } from "@/lib/hooks/repo-intel";
import { useRebuildIndex } from "../../useRebuildIndex";
import { FocusHandover } from "../FocusHandover";
import { LoadingButton } from "../LoadingButton";

interface IIndexAlertsProps {
  repoId: string;
  blast: BlastRadiusResponse;
  focusHandoverRef: RefObject<boolean>;
}

/** The message keys for a rebuild's error. */
function getRebuildErrorKeys(error: Error): IRebuildAlertKeys {
  if (error instanceof RebuildTimeoutError) {
    return { title: "rebuild.timedOut.title", text: "rebuild.timedOut.text" };
  }

  if (error instanceof RebuildFailedError) {
    return REBUILD_FAILURE_KEYS[error.reason];
  }

  return { title: "rebuild.failed" };
}

export function IndexAlerts({ repoId, blast, focusHandoverRef }: IIndexAlertsProps) {
  const t = useTranslations("blast");
  const { rebuild, isRebuilding, rebuildError } = useRebuildIndex(repoId);

  const { degraded, reason, coverage } = blast;
  const isIncomplete = checkIsMapIncomplete(blast);
  const failureKeys = rebuildError && !isRebuilding ? getRebuildErrorKeys(rebuildError) : null;

  if (!isIncomplete && !failureKeys) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2 text-[13px]">
      {isIncomplete && (
        <Alert
          tone="warn"
          title={degraded ? t("incompleteIndex") : t("mayBeIncomplete")}
          action={
            checkCanRebuildHelp(blast) && (
              <FocusHandover handoverRef={focusHandoverRef}>
                <LoadingButton kind="ghost" isLoading={isRebuilding} onClick={rebuild}>
                  {t("rebuild.button")}
                </LoadingButton>
              </FocusHandover>
            )
          }
        >
          {degraded && reason && <p className="m-0">{t(BLAST_REASON_KEYS[reason])}</p>}
          {coverage.files_not_indexed > 0 && (
            <p className="m-0">{t("coverage.notIndexed", { count: coverage.files_not_indexed })}</p>
          )}
          {coverage.files_saved < coverage.files_total && (
            <p className="m-0">
              {t("coverage.partialFiles", { covered: coverage.files_saved, total: coverage.files_total })}
            </p>
          )}
        </Alert>
      )}

      {failureKeys && (
        <Alert tone="crit" title={t(failureKeys.title)}>
          {failureKeys.text && <p className="m-0">{t(failureKeys.text)}</p>}
        </Alert>
      )}
    </div>
  );
}
