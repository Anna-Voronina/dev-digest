"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SectionLabel, Button, SEV } from "@devdigest/ui";
import {
  DiffViewer,
  type CommentDraftsType,
  type DiffCommentApi,
  type IDiffNotes,
} from "@/components/diff-viewer";
import { usePrComments, useCreatePrComment, usePrReviews, useFindingAction } from "@/lib/hooks/reviews";
import { notify } from "@/lib/toast";
import { SEVERITY_MARK_KEYS } from "@/domains/reviews/constants";
import { useDiffOrder } from "@/domains/reviews/hooks/useDiffOrder";
import type { IDiffJump } from "@/domains/reviews/types";
import {
  getDiffFindings,
  getPathsWithActiveFindings,
  hasCompletedReview,
  isActiveFinding,
} from "@/domains/reviews/utils";
import type { PrFile } from "@devdigest/shared";
import { FindingCard } from "../FindingCard";
import { DiffOrderSwitch } from "./_components/DiffOrderSwitch";
import { SmartDiffGroups } from "./_components/SmartDiffGroups";

interface DiffTabProps {
  prId: string | null;
  /** "owner/repo", for the file links of the findings; null until the repo is loaded. */
  repoFullName: string | null;
  /** The groups of Smart order reload when it changes. */
  headSha: string;
  /** The PR's totals from GitHub, the same as in the PR header. */
  filesCount: number;
  additions: number;
  deletions: number;
  files: PrFile[];
  /** Inline commenting is offered only on open PRs (GitHub rejects otherwise). */
  canComment?: boolean;
  /** How far from the top a group's header stays while scrolling: the PR header's height. */
  stickyTop: number;
  /** A file to open and scroll to, from another tab. */
  jump?: IDiffJump | null;
  onJumpDone?: () => void;
}

export function DiffTab({
  prId,
  repoFullName,
  headSha,
  filesCount,
  additions,
  deletions,
  files,
  canComment,
  stickyTop,
  jump,
  onJumpDone,
}: DiffTabProps) {
  const t = useTranslations("prReview");
  const { order, setOrder } = useDiffOrder();
  const { data: comments } = usePrComments(prId);
  const create = useCreatePrComment(prId);
  const { data: reviews, isError: isReviewsError, refetch: refetchReviews } = usePrReviews(prId);
  const findingAction = useFindingAction();
  // One switch for the GitHub comments and the finding cards. Both start visible.
  const [isContentVisible, setIsContentVisible] = React.useState(true);
  // Unsent comments live as long as the tab: the list under them is rebuilt on an order
  // switch, a closed group or a groups reload.
  const [commentDrafts] = React.useState<CommentDraftsType>(() => new Map());

  const hasFiles = files.length > 0;
  // Smart order is the only one that needs the roles, so only it asks for them.
  const isGrouped = hasFiles && order === "smart";

  const commenting: DiffCommentApi = {
    comments: comments ?? [],
    canComment: !!canComment && !!prId,
    showComments: isContentVisible,
    posting: create.isPending,
    drafts: commentDrafts,
    onSubmit: async (input) => {
      try {
        const res = await create.mutateAsync(input);
        setIsContentVisible(true); // a just-posted comment shouldn't stay hidden
        return res;
      } catch (err) {
        notify.error(err instanceof Error ? err.message : "Couldn't post the comment to GitHub.");
        throw err;
      }
    },
  };

  // The dots, counters and cards all come from this one list.
  const findings = getDiffFindings(reviews ?? [], files);
  const pathsWithFindings = getPathsWithActiveFindings(findings);

  const notes: IDiffNotes = {
    items: findings.map((finding) => {
      const severity = SEV[finding.severity];

      return {
        id: finding.id,
        path: finding.file,
        line: finding.start_line,
        // A dismissed finding keeps its card, but no longer marks the line or the file.
        mark: isActiveFinding(finding)
          ? { color: severity.c, icon: severity.icon, label: t(SEVERITY_MARK_KEYS[finding.severity]) }
          : null,
        content: (
          <FindingCard
            f={finding}
            defaultExpanded={isActiveFinding(finding)}
            pending={findingAction.isPending}
            repoFullName={repoFullName}
            headSha={headSha}
            onAction={(action) => findingAction.mutate({ findingId: finding.id, action, prId: prId ?? undefined })}
          />
        ),
      };
    }),
    isContentVisible,
    markedFileLabel: t("smartDiff.fileHasFindings"),
    unplacedTitle: t("smartDiff.unplacedFindings"),
  };

  // Dismissed findings have a card too, so they count.
  const contentCount = (comments?.length ?? 0) + notes.items.length;

  // Decided by missing data, so a failed reload in the background keeps the findings.
  const hasFindingsFailed = isReviewsError && !reviews;
  // Only loaded reviews can tell that there is none yet.
  const isAwaitingReview = hasFiles && !!reviews && !hasCompletedReview(reviews);

  return (
    <section>
      <SectionLabel icon="Code">{t(isGrouped ? "smartDiff.smartOrderTitle" : "smartDiff.originalOrderTitle")}</SectionLabel>
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-text-secondary">
          {t("smartDiff.filesCount", { count: filesCount })} ·{" "}
          <span className="mono tnum">
            <span className="text-(--code-add-text)">+{additions}</span>{" "}
            <span className="text-(--code-del-text)">−{deletions}</span>
          </span>
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {hasFiles && <DiffOrderSwitch order={order} onChange={setOrder} />}
          {contentCount > 0 && (
            <Button
              kind="ghost"
              size="sm"
              icon={isContentVisible ? "EyeOff" : "Eye"}
              onClick={() => setIsContentVisible((wasVisible) => !wasVisible)}
            >
              {t(isContentVisible ? "smartDiff.hideComments" : "smartDiff.showComments", { count: contentCount })}
            </Button>
          )}
        </div>
      </div>
      {hasFindingsFailed && (
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <p role="alert" className="text-[13px] text-crit">
            {t("smartDiff.findingsFailed")}
          </p>
          <Button type="button" kind="secondary" size="sm" onClick={() => refetchReviews()}>
            {t("smartDiff.tryAgain")}
          </Button>
        </div>
      )}
      {isAwaitingReview && <p className="mb-3 text-[13px] text-text-muted">{t("smartDiff.noReview")}</p>}
      {isGrouped ? (
        <SmartDiffGroups
          prId={prId}
          headSha={headSha}
          files={files}
          commenting={commenting}
          notes={notes}
          pathsWithFindings={pathsWithFindings}
          stickyTop={stickyTop}
          jump={jump}
          onJumpDone={onJumpDone}
        />
      ) : (
        <DiffViewer files={files} commenting={commenting} notes={notes} jump={jump} onJumpDone={onJumpDone} />
      )}
    </section>
  );
}
