/* /repos/:repoId/conventions — scan a repo for its house rules, decide on each
   one in the Pending / Accepted / Rejected tabs, and merge the accepted ones
   into a skill. Old cards stay on screen during a re-scan; a failed scan shows
   a panel with the reason. */
"use client";

import { useState } from "react";
import { useFormatter, useNow, useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Skeleton } from "@devdigest/ui";
import type { ConventionScan } from "@devdigest/shared";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import {
  useExtractConventions,
  useIsExtractingConventions,
  useLastExtractionError,
} from "@/domains/conventions/mutations";
import { useConventionsTab } from "@/domains/conventions/hooks/useConventionsTab";
import { useConventions } from "@/domains/conventions/queries";
import { filterAcceptedConventions } from "@/domains/conventions/utils";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { ConventionTabsList } from "../ConventionTabsList";
import { CreateConventionSkillModal } from "../CreateConventionSkillModal";

const NOW_UPDATE_INTERVAL_MS = 60_000;

interface IConventionsViewProps {
  repoId: string;
}

export function ConventionsView({ repoId }: IConventionsViewProps) {
  const t = useTranslations("conventions");
  const format = useFormatter();
  const now = useNow({ updateInterval: NOW_UPDATE_INTERVAL_MS });
  const { activeRepo } = useActiveRepo();
  const isRepoNotFound = useRepoNotFound(repoId);
  const { data: overview, isLoading, isError, refetch } = useConventions(repoId);
  const { mutate: startExtraction } = useExtractConventions(repoId);
  const isExtracting = useIsExtractingConventions(repoId);
  const lastScanError = useLastExtractionError(repoId);
  const { tab, setTab } = useConventionsTab();
  const [isSkillModalOpen, setIsSkillModalOpen] = useState(false);

  const repoName = activeRepo?.full_name ?? t("page.repoFallback");
  const conventions = overview?.candidates ?? [];
  const acceptedConventions = filterAcceptedConventions(conventions);
  const lastScan = overview?.last_scan ?? null;
  const hasConventions = conventions.length > 0;
  const isNeverScanned = overview !== undefined && lastScan === null && !hasConventions;
  const hasNoResults = lastScan !== null && !hasConventions;

  const formatLastScan = (scan: ConventionScan): string => {
    // `now` only moves once a minute, so a fresh scan could look like it's in the future.
    const scannedAt = new Date(scan.scanned_at);
    const referenceTime = scannedAt > now ? scannedAt : now;
    const time = format.relativeTime(scannedAt, { now: referenceTime, style: "narrow" });

    return t("page.lastScan", { count: scan.sample_count, time });
  };

  const handleExtract = () => {
    startExtraction(undefined, {
      onSuccess: () => {
        // New suggestions are pending: show them.
        setTab("pending");
      },
    });
  };

  const handleTabChange = (nextTab: string) => {
    setTab(nextTab);
  };

  const handleRetry = () => {
    void refetch();
  };

  const handleOpenSkillModal = () => {
    setIsSkillModalOpen(true);
  };

  const handleCloseSkillModal = () => {
    setIsSkillModalOpen(false);
  };

  const crumb = [{ label: t("page.crumbLab") }, { label: t("page.crumbConventions") }];

  if (isRepoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      {isSkillModalOpen && (
        <CreateConventionSkillModal
          repoName={repoName}
          conventions={acceptedConventions}
          onClose={handleCloseSkillModal}
        />
      )}
      <div className="mx-auto max-w-[880px] px-4 pb-10 pt-5 sm:px-7">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="break-words text-[22px] font-bold tracking-tight">
              {t("page.headingPrefix")}
              <span className="mono">{repoName}</span>
            </h1>
            <p className="mt-1 text-[13px] text-text-secondary">
              {lastScan ? formatLastScan(lastScan) : t("page.subtitle")}
            </p>
          </div>
          {(hasConventions || hasNoResults) && (
            <div className="flex flex-wrap items-center gap-2.5">
              {hasConventions && (
                <span className="tnum text-xs text-text-muted">
                  {t("page.acceptedCount", { accepted: acceptedConventions.length, total: conventions.length })}
                </span>
              )}
              <Button kind="secondary" size="sm" icon="RefreshCw" loading={isExtracting} onClick={handleExtract}>
                {isExtracting ? t("page.scanning") : t("page.rescan")}
              </Button>
              {hasConventions && (
                <Button
                  kind="primary"
                  size="sm"
                  icon="Sparkles"
                  disabled={isExtracting || acceptedConventions.length === 0}
                  onClick={handleOpenSkillModal}
                >
                  {t("page.createSkill")}
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Always in the page, so screen readers announce the text when a scan starts. */}
        <p role="status" className={isExtracting ? "mb-4 text-[13px] text-text-secondary" : "sr-only"}>
          {isExtracting && t("page.scanningHint")}
        </p>

        {isLoading && (
          <div role="status" aria-label={t("page.loading")} className="flex flex-col gap-3">
            <Skeleton height={190} />
            <Skeleton height={190} />
            <Skeleton height={190} />
          </div>
        )}
        {lastScanError && !isExtracting && (
          // Above everything else: old cards stay below it, and a failed first scan sits above the empty state.
          <div className="mb-4 rounded-[9px] border border-border bg-bg-elevated">
            <ErrorState title={t("page.scanError.title")} body={lastScanError.message} onRetry={handleExtract} />
          </div>
        )}
        {isError && !overview && <ErrorState body={t("page.loadError")} onRetry={handleRetry} />}
        {isNeverScanned && (
          <EmptyState
            icon="ListChecks"
            title={t("page.empty.title")}
            body={t("page.empty.body")}
            cta={isExtracting ? t("page.scanning") : t("page.empty.cta")}
            onCta={handleExtract}
            ctaLoading={isExtracting}
          />
        )}
        {hasNoResults && (
          <EmptyState
            icon="ListChecks"
            title={t("page.noResults.title")}
            body={t("page.noResults.body", { count: lastScan.sample_count })}
          />
        )}
        {hasConventions && (
          <>
            <p className="mb-3 text-xs text-text-muted">{t("page.rescanHint")}</p>
            <ConventionTabsList
              repoId={repoId}
              conventions={conventions}
              tab={tab}
              onTabChange={handleTabChange}
              repoFullName={activeRepo?.full_name}
              isLocked={isExtracting}
            />
          </>
        )}
      </div>
    </AppShell>
  );
}
