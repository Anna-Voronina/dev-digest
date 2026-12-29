/* BlastRadiusCard — what the PR's changed files may affect: the changed symbols,
   their callers, and the endpoints and cron jobs reached through them, then the
   prior PRs on the same files. A loaded map stays on screen when a reload fails. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, Card, SectionLabel, Skeleton } from "@devdigest/ui";
import type { BlastRadiusResponse } from "@devdigest/shared";
import { useRetryableError } from "@/lib/hooks/useRetryableError";
import { useBlastRadius } from "@/domains/blast/queries";
import type { IRebuildIndex } from "@/domains/blast/types";
import {
  checkIsMapIncomplete,
  checkIsUnsureOfCallers,
  checkShowsAllSymbols,
  getMapMessage,
  getSymbolKey,
  listSymbolsWithoutCallers,
} from "@/domains/blast/utils";
import { BlastGraphModal } from "./_components/BlastGraphModal";
import { BlastSymbolRow } from "./_components/BlastSymbolRow";
import { BlastTotals } from "./_components/BlastTotals";
import { IndexAlerts } from "./_components/IndexAlerts";
import { IndexedCommit } from "./_components/IndexedCommit";
import { PriorPulls } from "./_components/PriorPulls";
import { LoadingButton } from "./_components/LoadingButton";
import { UncalledSymbols } from "./_components/UncalledSymbols";

/**
 * A section of the card with the line that separates it from the next one. The line is
 * below, so a section that is hidden or missing takes its line with it.
 */
const SECTION_CLASS = "mb-4 border-b border-border pb-4";

/** Which symbols start open, as decided by the first map with callers. */
interface IInitialRows {
  isAllOpen: boolean;
  firstKey: string;
}

interface IBlastRadiusCardProps {
  prId: string | null;
  /** "owner/repo"; null until the repo is loaded. */
  repoFullName: string | null;
  headSha: string;
  /** The PR's changed files. */
  paths: string[];
  /**
   * From an owner that stays mounted longer than the card, so that a failed rebuild's alert
   * stays.
   */
  rebuildIndex: IRebuildIndex;
}

export function BlastRadiusCard({
  prId,
  repoFullName,
  headSha,
  paths,
  rebuildIndex,
}: IBlastRadiusCardProps) {
  const t = useTranslations("blast");
  const { mapQuery, blast } = useBlastRadius(prId, headSha, paths);
  const { isFetching } = mapQuery;
  const { shownError, retry } = useRetryableError(mapQuery);
  const [initialRows, setInitialRows] = React.useState<IInitialRows | null>(null);
  // The user's own choices by symbol key, so a reload doesn't undo them.
  const [openChoices, setOpenChoices] = React.useState<Record<string, boolean>>({});

  const [isGraphOpen, setIsGraphOpen] = React.useState(false);
  // The rebuild button is in the title row or in the alert, and keeps the focus when it moves.
  const rebuildFocusRef = React.useRef(false);

  const downstream = blast?.downstream ?? [];
  const firstImpact = downstream[0];

  if (!initialRows && firstImpact) {
    setInitialRows({
      isAllOpen: checkShowsAllSymbols(downstream),
      firstKey: getSymbolKey(firstImpact.file, firstImpact.symbol),
    });
  }

  // A reload without callers closes the graph, and it stays closed.
  if (isGraphOpen && downstream.length === 0) {
    setIsGraphOpen(false);
  }

  const message = blast ? getMapMessage(blast) : null;
  const isMapIncomplete = blast ? checkIsMapIncomplete(blast) : false;
  // Then the totals show no zero counts, because they aren't certain.
  const isUnsureOfCallers = blast ? checkIsUnsureOfCallers(blast) : false;
  const uncalledSymbols = blast ? listSymbolsWithoutCallers(blast) : [];

  const handleOpenGraph = (event: React.MouseEvent<HTMLButtonElement>) => {
    // Not every browser focuses a clicked button, and the dialog returns the focus there.
    event.currentTarget.focus();
    setIsGraphOpen(true);
  };

  const handleToggle = (key: string, isOpen: boolean) => {
    setOpenChoices((choices) => {
      return { ...choices, [key]: !isOpen };
    });
  };

  return (
    <section aria-label={t("title")}>
      <Card>
        <SectionLabel
          icon="Workflow"
          right={
            blast && (
              // `relative` keeps the screen-reader text inside the row.
              <div className="relative flex flex-wrap items-center justify-end gap-2">
                <IndexedCommit
                  rebuildIndex={rebuildIndex}
                  blast={blast}
                  focusHandoverRef={rebuildFocusRef}
                />
                {downstream.length > 0 && (
                  <Button kind="secondary" size="sm" icon="Network" onClick={handleOpenGraph}>
                    {t("view.graph")}
                  </Button>
                )}
              </div>
            )
          }
        >
          {t("title")}
        </SectionLabel>

        {!blast && !shownError && (
          <div role="status" className={`flex flex-col gap-2.5 ${SECTION_CLASS}`}>
            <p className="m-0 text-[13px] text-text-secondary">{t("loading")}</p>
            <Skeleton height={18} />
            <Skeleton height={72} />
          </div>
        )}

        {/* Above the last map too, when the map of a new commit or other files didn't load. */}
        {!mapQuery.data && shownError && (
          <div className={`flex flex-wrap items-center gap-3 ${SECTION_CLASS}`}>
            <p role="alert" className="m-0 text-[13px] text-crit">
              {t("loadFailed")}
            </p>
            <LoadingButton kind="secondary" isLoading={isFetching} onClick={retry}>
              {t("tryAgain")}
            </LoadingButton>
          </div>
        )}

        {blast && (
          <>
            {/* Hidden when it has nothing: no symbols to count, and nothing to warn about. */}
            <div className={`flex flex-col gap-3 empty:hidden ${SECTION_CLASS}`}>
              {blast.changed_symbols.length > 0 && (
                <BlastTotals totals={blast.totals} hasOnlySymbols={isUnsureOfCallers} />
              )}

              <IndexAlerts
                rebuildIndex={rebuildIndex}
                blast={blast}
                focusHandoverRef={rebuildFocusRef}
              />
            </div>

            <div className={`flex flex-col gap-3 ${SECTION_CLASS}`}>
              {message && <p className="m-0 text-[13px] text-text-secondary">{t(message.key, message.values)}</p>}

              {downstream.length > 0 && (
                <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
                  {downstream.map((impact) => {
                    const key = getSymbolKey(impact.file, impact.symbol);
                    const isOpen =
                      openChoices[key] ?? Boolean(initialRows?.isAllOpen || initialRows?.firstKey === key);

                    return (
                      <li key={key}>
                        <BlastSymbolRow
                          impact={impact}
                          isOpen={isOpen}
                          onToggle={() => handleToggle(key, isOpen)}
                          repoFullName={repoFullName}
                          indexedSha={blast.indexed_sha}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}

              {uncalledSymbols.length > 0 && (
                <UncalledSymbols symbols={uncalledSymbols} isMapIncomplete={isMapIncomplete} />
              )}
            </div>
          </>
        )}

        {/* Outside the map's states: its request doesn't wait for the map, or depend on it. */}
        <PriorPulls prId={prId} headSha={headSha} paths={paths} repoFullName={repoFullName} />
      </Card>

      {isGraphOpen && blast && (
        <BlastGraphModal blast={blast} repoFullName={repoFullName} onClose={() => setIsGraphOpen(false)} />
      )}
    </section>
  );
}
