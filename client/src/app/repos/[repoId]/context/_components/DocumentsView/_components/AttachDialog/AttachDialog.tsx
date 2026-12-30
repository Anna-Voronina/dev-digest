/* AttachDialog — attaches one document to agents and skills, and detaches it, showing what
   that does to each token total and which skills give an agent the document. It can't be closed while it saves: the toast and
   `onClose` only run while it's mounted. */
"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type {
  AgentAttachments,
  DocumentProblem,
  ProjectAttachments,
  ProjectDocument,
  SkillAttachments,
} from "@devdigest/shared";
import { Badge, Button, Checkbox, ErrorState, Icon, Modal, Skeleton } from "@devdigest/ui";
import { BreakablePath } from "@/app/_components/BreakablePath";
import { DOCUMENT_SOFT_CAP_TOKENS } from "@/domains/project-context/constants";
import { useChangeAttachments } from "@/domains/project-context/mutations";
import { useAttachments, useDocuments } from "@/domains/project-context/queries";
import {
  applyAttachmentChanges,
  countTokens,
  listAgentPaths,
  listSkillsWithDocument,
} from "@/domains/project-context/utils";
import { formatTokenCount } from "@/lib/format-cost";
import { useToast } from "@/lib/toast";

/** Why the document can't be newly attached. A document in the list is never missing. */
const CANNOT_ATTACH_KEYS: Record<DocumentProblem, string | null> = {
  missing: null,
  too_large: "dialog.cannotAttach.too_large",
  empty: "dialog.cannotAttach.empty",
};

/** Why a review doesn't send the document, although a skill has it. */
const SKIPPED_REASON_KEYS: Record<DocumentProblem, string | null> = {
  missing: null,
  too_large: "dialog.skippedReason.too_large",
  empty: "dialog.skippedReason.empty",
};

interface IAttachDialogProps {
  repoId: string;
  document: ProjectDocument;
  onClose: () => void;
}

/** One agent or skill, as its row shows it. */
interface ITargetRow {
  id: string;
  name: string;
  isSaved: boolean;
  isChecked: boolean;
  isLocked: boolean;
}

function listIds(rows: ITargetRow[], isListed: (row: ITargetRow) => boolean): string[] {
  return rows.filter(isListed).map((row) => {
    return row.id;
  });
}

interface ITokenChange {
  before: number;
  after: number;
}

function TokenChange({ before, after }: ITokenChange) {
  const t = useTranslations("context");

  return (
    <span className="mono tnum text-xs text-text-muted">
      {t("dialog.tokenChange", { before: formatTokenCount(before), after: formatTokenCount(after) })}
    </span>
  );
}

interface ITargetItemProps {
  row: ITargetRow;
  isSaving: boolean;
  /** Missing when the row has no part in the change. */
  change: ITokenChange | null;
  isOverCap?: boolean;
  onToggle: (row: ITargetRow, isChecked: boolean) => void;
  /** Notes under the name. */
  children?: ReactNode;
}

/** The name in a column that wraps, and the total at the right, next to the name's first line. */
function TargetItem({ row, isSaving, change, isOverCap = false, onToggle, children }: ITargetItemProps) {
  const t = useTranslations("context");

  return (
    <li className="flex items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Checkbox
          label={<span className="min-w-0 [overflow-wrap:anywhere]">{row.name}</span>}
          checked={row.isChecked}
          disabled={row.isLocked || isSaving}
          onChange={(isChecked) => onToggle(row, isChecked)}
        />
        {children}
      </div>

      {change && (
        <div className="flex shrink-0 flex-col items-end gap-1">
          {/* As high as one line of the name. */}
          <span className="flex h-[21px] items-center whitespace-nowrap">
            <TokenChange {...change} />
          </span>
          {isOverCap && (
            <Badge color="var(--crit)" bg="var(--crit-bg)" icon="AlertTriangle">
              {t("softCap")}
            </Badge>
          )}
        </div>
      )}
    </li>
  );
}

export function AttachDialog({ repoId, document, onClose }: IAttachDialogProps) {
  const t = useTranslations("context");
  const toast = useToast();
  const { data: overview } = useDocuments(repoId);
  const { data: attachments, isError, refetch } = useAttachments(repoId);
  const changeAttachments = useChangeAttachments(repoId);
  // Only what the user changed, by agent or skill id. The rest follows the saved attachments,
  // also when a reload replaces them.
  const [choices, setChoices] = useState<Record<string, boolean>>({});

  const describeTarget = (target: SkillAttachments): ITargetRow => {
    const isSaved = target.documents.some((attached) => {
      return attached.path === document.path;
    });
    // An unusable document can only be detached.
    const isLocked = document.problem !== null && !isSaved;
    const isChecked = !isLocked && (choices[target.id] ?? isSaved);

    return { id: target.id, name: target.name, isSaved, isChecked, isLocked };
  };

  const agentRows = attachments?.agents.map(describeTarget) ?? [];
  const skillRows = attachments?.skills.map(describeTarget) ?? [];
  const attach = {
    agent_ids: listIds(agentRows, (row) => row.isChecked && !row.isSaved),
    skill_ids: listIds(skillRows, (row) => row.isChecked && !row.isSaved),
  };
  const detach = {
    agent_ids: listIds(agentRows, (row) => !row.isChecked && row.isSaved),
    skill_ids: listIds(skillRows, (row) => !row.isChecked && row.isSaved),
  };
  const hasChanges = [attach, detach].some((targets) => {
    return targets.agent_ids.length > 0 || targets.skill_ids.length > 0;
  });

  const attachmentsAfter = attachments
    ? applyAttachmentChanges(
        attachments,
        document,
        listIds(agentRows, (row) => row.isChecked),
        listIds(skillRows, (row) => row.isChecked),
      )
    : undefined;
  const isSaving = changeAttachments.isPending;
  const cannotAttachKey = document.problem ? CANNOT_ATTACH_KEYS[document.problem] : null;

  const skippedReasonKey = document.problem ? SKIPPED_REASON_KEYS[document.problem] : null;

  const countAgentTokens = (agent: AgentAttachments, source: ProjectAttachments) => {
    return countTokens(listAgentPaths(agent, source.skills), overview?.documents ?? []);
  };

  const handleToggle = (row: ITargetRow, isChecked: boolean) => {
    setChoices((current) => {
      const next = { ...current };

      // Back at the saved state, there is no choice left to keep.
      if (isChecked === row.isSaved) {
        delete next[row.id];
      } else {
        next[row.id] = isChecked;
      }

      return next;
    });
  };

  const handleSave = () => {
    changeAttachments.mutate(
      { path: document.path, attach, detach },
      {
        onSuccess: () => {
          toast.success(t("dialog.savedToast"));
          onClose();
        },
      },
    );
  };

  /** The agent's total, when the row shows it, and the skills that give an unchecked agent the document. */
  const describeAgent = (row: ITargetRow, index: number) => {
    const agent = attachments?.agents[index];
    const agentAfter = attachmentsAfter?.agents[index];

    if (!attachments || !attachmentsAfter || !overview || !agent || !agentAfter) {
      return { change: null, skillNames: [] };
    }

    const before = countAgentTokens(agent, attachments);
    const after = countAgentTokens(agentAfter, attachmentsAfter);
    const skillNames = row.isChecked
      ? []
      : listSkillsWithDocument(agentAfter, attachmentsAfter.skills, document.path).map((skill) => skill.name);
    // A saved agent that isn't checked was just unchecked.
    const isShown = row.isChecked || row.isSaved || before !== after || skillNames.length > 0;

    return { change: isShown ? { before, after } : null, skillNames };
  };

  /** The total of the skill's own documents, when the skill has a part in this change. */
  const describeSkillChange = (row: ITargetRow, index: number): ITokenChange | null => {
    const skill = attachments?.skills[index];
    const skillAfter = attachmentsAfter?.skills[index];

    if (!overview || !skill || !skillAfter || !(row.isChecked || row.isSaved)) {
      return null;
    }

    const countSkillTokens = (source: SkillAttachments) => {
      return countTokens(
        source.documents.map((attached) => attached.path),
        overview.documents,
      );
    };

    return { before: countSkillTokens(skill), after: countSkillTokens(skillAfter) };
  };

  return (
    <Modal
      width={560}
      title={t("dialog.title")}
      subtitle={
        <span className="mono">
          <BreakablePath path={document.path} />
        </span>
      }
      onClose={isSaving ? undefined : onClose}
      closeOnEscape
      footer={
        <div className="flex justify-end gap-2.5">
          <Button kind="ghost" onClick={onClose} disabled={isSaving}>
            {t("dialog.cancel")}
          </Button>
          <Button kind="primary" onClick={handleSave} disabled={!hasChanges || isSaving}>
            {isSaving ? t("dialog.saving") : t("dialog.save")}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 px-6 py-4">
        {changeAttachments.isError && (
          <p role="alert" className="m-0 rounded-md bg-crit-bg px-3 py-2 text-[13px] text-crit [overflow-wrap:anywhere]">
            {t("dialog.saveError", { message: changeAttachments.error.message })}
          </p>
        )}
        {cannotAttachKey && <p className="m-0 text-[13px] text-text-secondary">{t(cannotAttachKey)}</p>}

        {!attachments && !isError && (
          <div className="flex flex-col gap-3">
            <Skeleton width="30%" height={18} />
            <Skeleton height={20} />
            <Skeleton height={20} />
            <Skeleton height={20} />
          </div>
        )}
        {!attachments && isError && (
          <ErrorState
            title={t("dialog.loadError")}
            onRetry={() => {
              void refetch();
            }}
          />
        )}

        {attachments && (
          <>
            <section className="flex flex-col gap-2">
              <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-text-muted">
                {t("dialog.agents")}
              </h3>
              {agentRows.length === 0 && <p className="m-0 text-[13px] text-text-muted">{t("dialog.noAgents")}</p>}
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {agentRows.map((row, index) => {
                  const { change, skillNames } = describeAgent(row, index);
                  const skillValues = { count: skillNames.length, names: skillNames.join(", ") };

                  return (
                    <TargetItem
                      key={row.id}
                      row={row}
                      isSaving={isSaving}
                      change={change}
                      isOverCap={change !== null && change.after > DOCUMENT_SOFT_CAP_TOKENS}
                      onToggle={handleToggle}
                    >
                      {/* Under the name: the checkbox and its gap are 26px wide. */}
                      {skillNames.length > 0 && !skippedReasonKey && (
                        <p className="pl-[26px] text-xs text-text-muted [overflow-wrap:anywhere]">
                          {t("dialog.fromSkills", skillValues)}
                        </p>
                      )}
                      {skillNames.length > 0 && skippedReasonKey && (
                        <p title={t(skippedReasonKey)} className="flex items-start gap-1.5 pl-[26px] text-xs text-text-secondary">
                          <Icon.AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0 text-warn" />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{t("dialog.skippedSkills", skillValues)}</span>
                        </p>
                      )}
                    </TargetItem>
                  );
                })}
              </ul>
            </section>

            <section className="flex flex-col gap-2">
              <h3 className="m-0 text-[11px] font-bold uppercase tracking-wider text-text-muted">
                {t("dialog.skills")}
              </h3>
              <p className="m-0 text-[12.5px] text-text-secondary">{t("inherits")}</p>
              {skillRows.length === 0 && <p className="m-0 text-[13px] text-text-muted">{t("dialog.noSkills")}</p>}
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {skillRows.map((row, index) => (
                  <TargetItem
                    key={row.id}
                    row={row}
                    isSaving={isSaving}
                    change={describeSkillChange(row, index)}
                    onToggle={handleToggle}
                  />
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
