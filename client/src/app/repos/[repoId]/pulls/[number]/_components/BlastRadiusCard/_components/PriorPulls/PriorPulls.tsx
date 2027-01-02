/* PriorPulls — merged PRs that changed the same files, as a block that starts closed.
   It has its own request, and a loaded list stays on screen when a reload fails. */
"use client";

import { useTranslations } from "next-intl";
import { LoadingButton } from "@devdigest/ui";
import { useRetryableError } from "@/lib/hooks/useRetryableError";
import { usePrHistory } from "@/domains/blast/queries";
import { ApiError } from "@/lib/api";
import { CollapsibleBlock } from "../../../CollapsibleBlock";
import { PriorPullRow } from "./_components/PriorPullRow";

interface IPriorPullsProps {
  prId: string | null;
  headSha: string;
  /** The PR's changed files. */
  paths: string[];
  /** "owner/repo"; null until the repo is loaded. */
  repoFullName: string | null;
}

export function PriorPulls({ prId, headSha, paths, repoFullName }: IPriorPullsProps) {
  const t = useTranslations("blast");
  const historyQuery = usePrHistory(prId, headSha, paths);
  const { data, isFetching } = historyQuery;
  const { shownError, retry } = useRetryableError(historyQuery);

  const isTokenMissing = shownError instanceof ApiError && shownError.code === "github_unavailable";

  return (
    <CollapsibleBlock
      icon="History"
      title={t("history.title")}
      count={data?.history.length}
      note={
        data !== undefined &&
        data.files_total > data.files_checked &&
        t("history.filesChecked", { checked: data.files_checked, total: data.files_total })
      }
    >
      {!data && !shownError && (
        <p role="status" className="m-0 px-3 py-2.5 text-[13px] text-text-secondary">
          {t("history.loading")}
        </p>
      )}

      {!data && shownError && isTokenMissing && (
        <p className="m-0 px-3 py-2.5 text-[13px] text-text-secondary">{t("history.noToken")}</p>
      )}

      {!data && shownError && !isTokenMissing && (
        <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
          <p role="alert" className="m-0 text-[13px] text-crit">
            {t("history.failed")}
          </p>
          <LoadingButton kind="secondary" isLoading={isFetching} onClick={retry}>
            {t("tryAgain")}
          </LoadingButton>
        </div>
      )}

      {data && data.history.length === 0 && (
        <p className="m-0 px-3 py-2.5 text-[13px] text-text-secondary">{t("history.empty")}</p>
      )}

      {data && data.history.length > 0 && (
        <ul className="m-0 list-none px-0 py-1">
          {data.history.map((priorPull) => {
            return <PriorPullRow key={priorPull.pr_number} priorPull={priorPull} repoFullName={repoFullName} />;
          })}
        </ul>
      )}
    </CollapsibleBlock>
  );
}
