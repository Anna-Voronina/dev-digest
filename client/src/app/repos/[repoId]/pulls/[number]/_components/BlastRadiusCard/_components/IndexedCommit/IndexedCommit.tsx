/* IndexedCommit — which commit the map comes from, for the card's title row, with the
   rebuild button when the warning doesn't have it. A rebuild takes the commit's place. */
"use client";

import type { RefObject } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { BlastRadiusResponse } from "@devdigest/shared";
import type { IRebuildIndex } from "@/domains/blast/types";
import { checkCanRebuild, checkCanRebuildHelp } from "@/domains/blast/utils";
import { FocusHandover } from "../FocusHandover";
import { LoadingButton } from "../LoadingButton";

const SHORT_SHA_LENGTH = 7;

interface IIndexedCommitProps {
  rebuildIndex: IRebuildIndex;
  blast: BlastRadiusResponse;
  focusHandoverRef: RefObject<boolean>;
}

export function IndexedCommit({ rebuildIndex, blast, focusHandoverRef }: IIndexedCommitProps) {
  const t = useTranslations("blast");
  const { rebuild, isRebuilding } = rebuildIndex;

  const { indexed_sha: indexedSha } = blast;
  const shortSha = indexedSha?.slice(0, SHORT_SHA_LENGTH);
  const fullText = shortSha ? t("indexedCommit", { sha: shortSha }) : t("unknownCommit");
  const hasButton = checkCanRebuild(blast) && !checkCanRebuildHelp(blast);

  return (
    <>
      {/* The minimum width keeps the row still when the two texts swap. */}
      <span className="flex min-w-22 items-center justify-end gap-1.5 text-xs text-text-muted">
        {isRebuilding ? (
          // Screen readers get the longer text from the status below.
          <span aria-hidden="true">{t("rebuild.runningShort")}</span>
        ) : (
          <span title={fullText} className="flex items-center gap-1.5">
            <Icon.GitCommit aria-hidden="true" size={13} className="shrink-0" />
            {shortSha ? (
              <>
                <span aria-hidden="true" className="mono">
                  {shortSha}
                </span>
                <span className="sr-only">{fullText}</span>
              </>
            ) : (
              <span>{fullText}</span>
            )}
          </span>
        )}
      </span>

      {hasButton && (
        <FocusHandover handoverRef={focusHandoverRef}>
          <LoadingButton
            kind="tertiary"
            label={t("rebuild.button")}
            tooltip={t("rebuild.tooltip")}
            isLoading={isRebuilding}
            onClick={rebuild}
          />
        </FocusHandover>
      )}

      {/* Always here, so screen readers announce the text when a rebuild starts. */}
      <p role="status" className="sr-only">
        {isRebuilding && t("rebuild.running")}
      </p>
    </>
  );
}
