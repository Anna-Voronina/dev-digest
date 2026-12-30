/* ConventionCard — one convention, read top to bottom: rule (editable in
   place), category, evidence, confidence, then a footer with the status and
   Accept / Reject. Editing the rule doesn't change the decision; clicking the
   active decision takes it back. */
"use client";

import { useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, Icon, ProgressBar } from "@devdigest/ui";
import type { ConventionCandidate, ConventionStatus } from "@devdigest/shared";
import { useUpdateConvention } from "@/domains/conventions/mutations";
import { getNextStatus } from "@/domains/conventions/utils";
import { EvidenceBlock } from "./_components/EvidenceBlock";
import { RuleEditor } from "./_components/RuleEditor";

/** Message keys (`conventions` namespace) for the footer's status line. */
const STATUS_TEXT_KEYS: Record<ConventionStatus, string> = {
  pending: "card.status.pending",
  accepted: "card.status.accepted",
  rejected: "card.status.rejected",
};

const BORDER_CLASSES: Record<ConventionStatus, string> = {
  pending: "border-border",
  accepted: "border-ok",
  rejected: "border-border",
};

interface IConventionCardProps {
  repoId: string;
  convention: ConventionCandidate;
  /** `owner/repo`, for the GitHub link to the evidence. */
  repoFullName?: string;
  /** Called once a decision is saved, with the new status; the card then leaves its tab. Not called when the save fails. */
  onDecisionSaved?: (status: ConventionStatus) => void;
  /** True during a scan, which may replace this convention. */
  isLocked?: boolean;
}

export function ConventionCard({
  repoId,
  convention,
  repoFullName,
  onDecisionSaved,
  isLocked = false,
}: IConventionCardProps) {
  const t = useTranslations("conventions");
  const ruleId = useId();
  // Two instances, so a decision being saved doesn't show the rule editor as saving.
  const updateDecision = useUpdateConvention(repoId);
  const updateRule = useUpdateConvention(repoId);
  const [isEditing, setIsEditing] = useState(false);
  const shouldFocusEditButtonRef = useRef(false);

  const isAccepted = convention.status === "accepted";
  const isRejected = convention.status === "rejected";
  const isBusy = isLocked || updateDecision.isPending || updateRule.isPending;
  const confidencePercent = Math.round(convention.confidence * 100);
  // `aria-disabled` instead of `disabled`: a disabled button would lose the keyboard focus on every click.
  const busyButtonProps = isBusy ? { "aria-disabled": true, style: { opacity: 0.6, cursor: "not-allowed" } } : {};

  const saveStatus = async (clickedStatus: ConventionStatus) => {
    if (isBusy) {
      return;
    }

    const nextStatus = getNextStatus(convention.status, clickedStatus);

    // Awaited rather than an onSuccess callback: the promise settles even after
    // the card has left its tab, which a mutate() callback doesn't.
    try {
      await updateDecision.mutateAsync({ id: convention.id, patch: { status: nextStatus } });
    } catch {
      // The global toast shows the error, and the list reloads.
      return;
    }

    onDecisionSaved?.(nextStatus);
  };

  const handleAccept = () => {
    void saveStatus("accepted");
  };

  const handleReject = () => {
    void saveStatus("rejected");
  };

  const handleStartEditing = () => {
    if (isBusy) {
      return;
    }

    setIsEditing(true);
  };

  const handleStopEditing = () => {
    shouldFocusEditButtonRef.current = true;
    setIsEditing(false);
  };

  const handleSaveRule = (rule: string) => {
    updateRule.mutate({ id: convention.id, patch: { rule } }, { onSuccess: handleStopEditing });
  };

  /** The editor replaces the edit button, so give the focus back once the button returns. */
  const focusReturnedEditButton = (button: HTMLButtonElement | null) => {
    if (button && shouldFocusEditButtonRef.current) {
      shouldFocusEditButtonRef.current = false;
      button.focus();
    }
  };

  return (
    <article
      aria-labelledby={ruleId}
      className={`rounded-[9px] border bg-bg-elevated p-4 transition-colors ${BORDER_CLASSES[convention.status]}`}
    >
      <div className={isRejected && !isEditing ? "opacity-60" : undefined}>
        {isEditing ? (
          <>
            <h2 id={ruleId} className="sr-only">
              {convention.rule}
            </h2>
            <RuleEditor
              rule={convention.rule}
              isSaving={updateRule.isPending}
              // Two saves of one convention at once could leave the card with the older answer.
              isLocked={isLocked || updateDecision.isPending}
              onSave={handleSaveRule}
              onCancel={handleStopEditing}
            />
          </>
        ) : (
          // The heading takes the free width, so the edit button stays in the top-right
          // corner on every card: where Save and Cancel appear while editing.
          <div className="flex items-start gap-3">
            <h2 id={ruleId} className="min-w-0 flex-1 break-words text-sm font-semibold leading-[1.4]">
              {convention.rule}
            </h2>
            <button
              ref={focusReturnedEditButton}
              type="button"
              title={t("card.edit")}
              aria-label={t("card.edit")}
              aria-disabled={isBusy}
              onClick={handleStartEditing}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-text-muted hover:bg-bg-hover hover:text-text-primary aria-disabled:cursor-not-allowed! aria-disabled:opacity-60"
            >
              <Icon.Edit size={13} />
            </button>
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {convention.category && (
            <Badge color="var(--accent-text)" bg="var(--accent-bg)">
              {convention.category}
            </Badge>
          )}
          {isAccepted && (
            <Badge color="var(--ok)" bg="var(--ok-bg)" icon="Check">
              {t("card.accepted")}
            </Badge>
          )}
          {isRejected && (
            <Badge color="var(--text-muted)" icon="X">
              {t("card.rejected")}
            </Badge>
          )}
        </div>
      </div>

      <div className={isRejected ? "opacity-60" : undefined}>
        <EvidenceBlock convention={convention} repoFullName={repoFullName} />
        <div className="mt-3 flex items-center gap-2.5">
          <div className="w-[130px]">
            <ProgressBar value={confidencePercent} height={5} />
          </div>
          <span className="tnum text-xs text-text-muted">{t("card.confidence", { percent: confidencePercent })}</span>
        </div>
      </div>

      {/* The decision comes last, after the evidence; the status says what it means. */}
      <div className="-mx-4 -mb-4 mt-3.5 flex flex-wrap items-center gap-3 rounded-b-[9px] border-t border-border bg-bg-surface px-4 py-2.5">
        <p className="m-0 min-w-0 flex-1 text-[12.5px] text-text-secondary">{t(STATUS_TEXT_KEYS[convention.status])}</p>
        <div className="flex shrink-0 gap-2">
          <Button
            {...busyButtonProps}
            type="button"
            kind={isAccepted ? "primary" : "secondary"}
            size="sm"
            icon="Check"
            aria-pressed={isAccepted}
            onClick={handleAccept}
          >
            {t("card.accept")}
          </Button>
          <Button
            {...busyButtonProps}
            type="button"
            kind={isRejected ? "danger" : "ghost"}
            size="sm"
            icon="X"
            aria-pressed={isRejected}
            onClick={handleReject}
          >
            {t("card.reject")}
          </Button>
        </div>
      </div>
    </article>
  );
}
