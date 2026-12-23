/* SkillCard — one skill in the Skills grid and in the editor's left list:
   name, type, description, source, global Enabled toggle (locked until the skill
   passes the injection check), injection warning, delete, the number
   of agents it is linked to and the current version. The name is the button that opens the skill; its
   ::after covers the card, so a click anywhere on the card opens it too, while
   the toggle and the delete button sit above that layer. The focus ring is drawn on that layer;
   `outline-none!` turns off the global :focus-visible ring on the name. */
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon, IconBtn, Toggle, type IconName } from "@devdigest/ui";
import type { SkillSource, SkillSummary } from "@devdigest/shared";
import { InjectionBadge } from "@/app/_components/InjectionBadge";
import { SkillTypeBadge } from "@/app/_components/SkillTypeBadge";
import { SKILL_SOURCE_LABEL_KEYS, SKILL_TYPE_COLORS } from "@/domains/skills/constants";
import { useUpdateSkill } from "@/domains/skills/mutations";
import { canEnableSkill, isUntrustedSource } from "@/domains/skills/utils";
import { useInvalidateAgentSkills } from "@/domains/agents/queries";
import { CheckSkillButton } from "../CheckSkillButton";
import { DeleteSkillModal } from "../DeleteSkillModal";

const SOURCE_ICONS: Record<SkillSource, IconName> = {
  manual: "Edit",
  imported_url: "Link",
  imported_file: "Upload",
  extracted: "Wrench",
  community: "Globe",
};

interface ISkillCardProps {
  skill: SkillSummary;
  /** The skill open in the editor next to the list. */
  isActive?: boolean;
  /** Card in the editor's left list: stacked with a gap below, as in the design. */
  isCompact?: boolean;
  onOpen: () => void;
  /** Runs after the skill is deleted from this card. */
  onDeleted?: () => void;
}

export function SkillCard({ skill, isActive = false, isCompact = false, onOpen, onDeleted }: ISkillCardProps) {
  const t = useTranslations("skills");
  const invalidateAgentSkills = useInvalidateAgentSkills();
  const updateSkill = useUpdateSkill({ onChanged: invalidateAgentSkills });

  const [isDeleteOpen, setIsDeleteOpen] = useState(false);

  const SourceIcon = Icon[SOURCE_ICONS[skill.source]];
  const typeColor = SKILL_TYPE_COLORS[skill.type];
  const canEnable = canEnableSkill(skill);
  const shouldReviewBeforeEnabling = canEnable && isUntrustedSource(skill.source) && !skill.enabled;
  const injectionStatus = skill.injection_check.status;

  const handleToggleEnabled = (enabled: boolean) => {
    updateSkill.mutate({ id: skill.id, patch: { enabled } });
  };

  const handleOpenDelete = () => {
    setIsDeleteOpen(true);
  };

  const handleCloseDelete = () => {
    setIsDeleteOpen(false);
  };

  return (
    <>
      <div
        data-item-id={skill.id}
        className={`relative flex cursor-pointer flex-col rounded-lg border ${isCompact ? "mb-2" : ""} p-3 ${
          isActive ? "border-border-strong bg-bg-hover" : "border-border bg-bg-elevated hover:bg-bg-hover"
        } ${skill.enabled || !canEnable ? "" : "opacity-60"}`}
      >
        <div className="flex items-center gap-2">
          <div
            className="grid size-6.5 shrink-0 place-items-center rounded-lg"
            style={{ color: typeColor, backgroundColor: `${typeColor}1f` }}
          >
            <Icon.Sparkles size={14} />
          </div>
          <button
            type="button"
            aria-current={isActive ? "true" : undefined}
            onClick={onOpen}
            className="mono min-w-0 flex-1 cursor-pointer truncate text-left text-[13px] font-semibold text-text-primary outline-none! after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:outline-accent"
          >
            {skill.name}
          </button>
          <label className="relative z-10 flex items-center">
            <span className="sr-only">{t("card.toggle", { name: skill.name })}</span>
            <Toggle
              on={skill.enabled}
              onChange={handleToggleEnabled}
              size={14}
              disabled={!canEnable}
              title={injectionStatus === "clean" ? undefined : t(`injection.lockedTitle.${injectionStatus}`)}
            />
          </label>
          <span className="relative z-10 -ml-1 inline-flex">
            <IconBtn icon="Trash" label={t("card.delete", { name: skill.name })} size={24} danger onClick={handleOpenDelete} />
          </span>
        </div>

        <div className="my-2 truncate text-xs leading-snug text-text-muted">{skill.description}</div>

        <div className="flex flex-wrap items-center gap-2">
          <SkillTypeBadge type={skill.type} />
          <span className="inline-flex items-center gap-1 text-xs text-text-muted">
            <SourceIcon size={11} />
            {t(SKILL_SOURCE_LABEL_KEYS[skill.source])}
          </span>
          {shouldReviewBeforeEnabling && (
            <span
              title={t("card.reviewBeforeEnablingTitle")}
              className="relative z-10 inline-flex items-center gap-1 text-xs font-medium text-warn"
            >
              <Icon.AlertTriangle size={11} />
              {t("card.reviewBeforeEnabling")}
            </span>
          )}
        </div>

        {!canEnable && (
          <div className="relative z-10 mt-2 flex w-fit flex-wrap items-center gap-2">
            <InjectionBadge status={injectionStatus} />
            {/* A flagged skill needs an edit, not another check, so its card has only the badge. */}
            {injectionStatus === "unchecked" && <CheckSkillButton skill={skill} kind="ghost" />}
          </div>
        )}

        <div className="mt-auto pt-2">
          <div className="flex items-center justify-between border-t border-border pt-2 text-xs text-text-muted">
            <span className="tnum">{t("card.agentCount", { count: skill.agent_count })}</span>
            <span className="mono">{t("detail.version", { version: skill.version })}</span>
          </div>
        </div>
      </div>
      {/* Outside the card: a disabled card is see-through, and the dialog would be too. */}
      {isDeleteOpen && <DeleteSkillModal skill={skill} onClose={handleCloseDelete} onDeleted={onDeleted} />}
    </>
  );
}
