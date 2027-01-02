/* PrOverview — the Overview tab: the PR Brief, its Review focus, the Intent next to the
   Risk areas, the Blast Radius, then the description. A click on a file of the
   brief opens it on Files changed, or says that it isn't in the PR's diff. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { PrDetail, ReviewFocusItem } from "@devdigest/shared";
import type { IRebuildIndex } from "@/domains/blast/types";
import { usePrBrief } from "@/domains/brief/queries";
import type { IBriefGeneration, IClickedItem, IMissingFile } from "@/domains/brief/types";
import { buildPrVersion, getBriefFileUrl } from "@/domains/brief/utils";
import { useRetryableError } from "@/lib/hooks/useRetryableError";
import { BlastRadiusCard } from "../BlastRadiusCard";
import { IntentCard } from "../IntentCard";
import { OverviewTab } from "../OverviewTab";
import { PrBriefCard } from "./_components/PrBriefCard";
import { ReviewFocusCard } from "./_components/ReviewFocusCard";
import { RiskAreasCard } from "./_components/RiskAreasCard";

interface IPrOverviewProps {
  prId: string | null;
  pr: PrDetail;
  /** "owner/repo"; null until the repo is loaded. */
  repoFullName: string | null;
  rebuildIndex: IRebuildIndex;
  /** From the page, so that a failed generation's error survives a change of the tab. */
  generation: IBriefGeneration;
  onOpenFile: (path: string, line: number | null) => void;
}

export function PrOverview({ prId, pr, repoFullName, rebuildIndex, generation, onOpenFile }: IPrOverviewProps) {
  const t = useTranslations("brief");
  const briefQuery = usePrBrief(prId, buildPrVersion(pr));
  const { data: state, isError, isFetching } = briefQuery;
  const { shownError, retry } = useRetryableError(briefQuery);
  const [clickedItem, setClickedItem] = React.useState<IClickedItem | null>(null);

  const brief = state?.brief ?? null;
  // The server's flag counts only while the last read worked, or a stopped API would
  // leave the button disabled forever.
  const isGenerating = generation.isGenerating || (Boolean(state?.is_generating) && !isError);
  const hasBriefBlocks = Boolean(brief) || isGenerating;
  const paths = pr.files.map((file) => {
    return file.path;
  });

  // Gone once another brief is shown.
  const shownItem = clickedItem && clickedItem.generatedAt === brief?.generated_at ? clickedItem : null;
  const missingFile: IMissingFile | null =
    shownItem && brief
      ? {
          itemKey: shownItem.itemKey,
          url: getBriefFileUrl(brief, repoFullName, shownItem.path, shownItem.line),
        }
      : null;

  const handleItemClick = (itemKey: string, path: string, line: number | null) => {
    if (paths.includes(path)) {
      setClickedItem(null);
      onOpenFile(path, line);
    } else if (brief) {
      const clickNumber = (clickedItem?.clickNumber ?? 0) + 1;

      setClickedItem({ itemKey, path, line, generatedAt: brief.generated_at, clickNumber });
    }
  };

  const handleRiskFileClick = (itemKey: string, path: string) => {
    handleItemClick(itemKey, path, null);
  };

  const handleFocusItemClick = (itemKey: string, item: ReviewFocusItem) => {
    handleItemClick(itemKey, item.file, item.line);
  };

  return (
    // `relative` keeps the screen-reader text inside the column.
    <div className="relative flex flex-col gap-6">
      <PrBriefCard
        prId={prId}
        brief={brief}
        isOutdated={Boolean(state?.is_outdated)}
        isLoaded={Boolean(state)}
        loadError={shownError}
        isReloading={isFetching}
        onReload={retry}
        isGenerating={isGenerating}
        generationError={generation.getError(brief?.generated_at ?? null)}
        onGenerate={generation.generate}
      />
      {hasBriefBlocks && (
        <ReviewFocusCard brief={brief} missingFile={missingFile} onItemClick={handleFocusItemClick} />
      )}
      {/* Both cards of a row are as high as the taller one. `min-w-0`, or long paths widen the page. */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className={`flex min-w-0 flex-col ${hasBriefBlocks ? "" : "xl:col-span-2"}`}>
          <IntentCard prId={prId} />
        </div>
        {hasBriefBlocks && (
          <div className="flex min-w-0 flex-col">
            <RiskAreasCard brief={brief} missingFile={missingFile} onFileClick={handleRiskFileClick} />
          </div>
        )}
      </div>
      <div className="min-w-0">
        <BlastRadiusCard
          prId={prId}
          repoFullName={repoFullName}
          headSha={pr.head_sha}
          paths={paths}
          rebuildIndex={rebuildIndex}
        />
      </div>
      <OverviewTab prBody={pr.body} />
      <p role="status" className="sr-only">
        {/* A new element for every click: a text that stays the same isn't read again. */}
        {shownItem && <span key={shownItem.clickNumber}>{t("notInDiff.announcement", { path: shownItem.path })}</span>}
      </p>
    </div>
  );
}
