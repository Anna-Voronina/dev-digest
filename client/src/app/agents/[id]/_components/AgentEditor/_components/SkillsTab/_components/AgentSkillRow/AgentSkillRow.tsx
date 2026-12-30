/* AgentSkillRow — one skill in an agent's Skills tab: drag handle (dimmed
   and disabled for unassigned skills and while a filter is set), name, current version, type,
   a warning when the skill is off globally or didn't pass the injection check,
   and the switch for this agent. Changes go to the tab's draft through `onToggle` and the tab's DndContext. */
"use client";

import { useTranslations } from "next-intl";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Badge, Icon, Toggle } from "@devdigest/ui";
import type { Skill } from "@devdigest/shared";
import { InjectionBadge } from "@/app/_components/InjectionBadge";
import { SkillTypeBadge } from "@/app/_components/SkillTypeBadge";
import { canEnableSkill } from "@/domains/skills/utils";

interface IAgentSkillRowProps {
  skill: Skill;
  /** Assigned to this agent. Not the same as `skill.enabled`, the global switch. */
  isAssigned: boolean;
  /** False for an unassigned skill and while a filter hides rows; the handle stays, dimmed. */
  canReorder: boolean;
  onToggle: (skill: Skill, isAssigned: boolean) => void;
}

export function AgentSkillRow({ skill, isAssigned, canReorder, onToggle }: IAgentSkillRowProps) {
  const t = useTranslations("agents");
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: skill.id,
    // `disabled: true` would stop only dragging; other rows could still be dropped on this one.
    disabled: { draggable: !canReorder, droppable: !canReorder },
    attributes: { roleDescription: t("skills.drag.role") },
  });
  const canEnable = canEnableSkill(skill);
  const isActive = isAssigned && skill.enabled;
  // A skill that failed the check later can still be switched off, but not back on.
  const isLocked = !isAssigned && !canEnable;

  const handleToggle = (nextIsAssigned: boolean) => {
    onToggle(skill, nextIsAssigned);
  };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`flex items-center gap-2.5 rounded-[7px] border border-border px-3 py-2 ${
        isActive ? "bg-bg-hover" : "bg-bg-elevated opacity-70"
      } ${isDragging ? "relative z-10 shadow-lg" : ""}`}
    >
      {/* `!` on the cursors, because the kit's global `button` cursor wins over a class. */}
      <button
        {...attributes}
        {...listeners}
        ref={setActivatorNodeRef}
        type="button"
        disabled={!canReorder}
        title={isAssigned && !canReorder ? t("skills.drag.paused") : undefined}
        aria-label={t("skills.drag.handle", { name: skill.name })}
        className={`flex h-6 w-6 shrink-0 cursor-grab! touch-none items-center justify-center rounded border-none bg-transparent text-text-muted active:cursor-grabbing! disabled:cursor-not-allowed! disabled:opacity-40 ${
          isAssigned ? "" : "pointer-events-none"
        }`}
      >
        <Icon.Menu size={14} />
      </button>
      <span className="mono min-w-0 flex-1 truncate text-[13px] font-semibold">{skill.name}</span>
      <span className="mono shrink-0 text-xs text-text-muted">{t("skills.version", { version: skill.version })}</span>
      <SkillTypeBadge type={skill.type} />
      <InjectionBadge status={skill.injection_check.status} />
      {canEnable && !skill.enabled && (
        <span title={t("skills.disabledGloballyTitle")}>
          <Badge color="var(--warn)" bg="var(--warn-bg)" icon="AlertTriangle">
            {t("skills.disabledGlobally")}
          </Badge>
        </span>
      )}
      <label className="flex items-center">
        <span className="sr-only">{t("skills.toggle", { name: skill.name })}</span>
        <Toggle
          on={isAssigned}
          onChange={handleToggle}
          size={14}
          disabled={isLocked}
          title={isLocked ? t("skills.lockedTitle") : undefined}
        />
      </label>
    </li>
  );
}
