import React from "react";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@devdigest/ui";
import type { PrFile } from "@devdigest/shared";
import { DiffViewer, type DiffCommentApi, type IDiffNotes } from "@/components/diff-viewer";
import { useSmartDiff } from "@/domains/reviews/queries";
import type { IDiffJump } from "@/domains/reviews/types";
import { groupFilesByRole } from "@/domains/reviews/utils";
import { DiffGroup } from "../DiffGroup";

interface ISmartDiffGroupsProps {
  prId: string | null;
  headSha: string;
  files: PrFile[];
  commenting: DiffCommentApi;
  notes: IDiffNotes;
  /** Files with a finding that still counts, for the groups' counters. */
  pathsWithFindings: Set<string>;
  /** Where the groups' headers stick. */
  stickyTop: number;
  jump?: IDiffJump | null;
  onJumpDone?: () => void;
}

/** The PR's files grouped by role. If the groups can't be loaded, the files show as one list. */
export function SmartDiffGroups({
  prId,
  headSha,
  files,
  commenting,
  notes,
  pathsWithFindings,
  stickyTop,
  jump,
  onJumpDone,
}: ISmartDiffGroupsProps) {
  const t = useTranslations("prReview");
  const paths = files.map((file) => {
    return file.path;
  });
  const { data: smartDiff, isError, refetch } = useSmartDiff(prId, headSha, paths);

  // Decided by missing data, so a failed reload in the background keeps the groups.
  if (smartDiff) {
    return (
      <div className="flex flex-col gap-3">
        {groupFilesByRole(files, smartDiff.groups).map((group) => {
          return (
            <DiffGroup
              key={group.role}
              role={group.role}
              files={group.files}
              commenting={commenting}
              notes={notes}
              pathsWithFindings={pathsWithFindings}
              stickyTop={stickyTop}
              jump={jump}
              onJumpDone={onJumpDone}
            />
          );
        })}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-[13px] text-crit">
            {t("smartDiff.groupsFailed")}
          </p>
          <Button type="button" kind="secondary" size="sm" onClick={() => refetch()}>
            {t("smartDiff.tryAgain")}
          </Button>
        </div>
        <DiffViewer files={files} commenting={commenting} notes={notes} jump={jump} onJumpDone={onJumpDone} />
      </div>
    );
  }

  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <Skeleton height={36} />
      <Skeleton height={36} />
      <Skeleton height={36} />
    </div>
  );
}
