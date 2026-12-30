/* SkillsTab — every skill in one list: the ones on for this agent first, in prompt
   order, then the rest. The user switches, filters and drags in a local draft, then
   saves the skills that are on (PUT /agents/:id/skills); off means not linked. A
   skill reaches the prompt only when it is on here AND on globally (Skills page). */
"use client";

import { useId, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type Modifier,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Alert, Badge, Button, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { Agent, AgentSkill, Skill } from "@devdigest/shared";
import { useSetAgentSkills } from "@/domains/agents/mutations";
import { useAgentSkills } from "@/domains/agents/queries";
import {
  appendAgentSkill,
  getEnabledAgentSkills,
  getUnassignedSkills,
  hasAgentSkillsChanged,
  moveAgentSkill,
  removeAgentSkill,
  toSetAgentSkillsInput,
} from "@/domains/agents/utils";
import { useInvalidateProjectContext } from "@/domains/project-context/queries";
import { useInvalidateSkills, useSkills } from "@/domains/skills/queries";
import { NoMatches } from "@/app/_components/NoMatches";
import { filterSkills } from "@/domains/skills/utils";
import { useActiveRepo } from "@/lib/repo-context";
import { useToast } from "@/lib/toast";
import { AgentSkillRow } from "./_components/AgentSkillRow";

interface ISkillsTabProps {
  agent: Agent;
}

/** Loading rows; those that don't fit are cut off. */
const SKELETON_ROW_COUNT = 8;

/** From this many rows on, the list is higher than its minimum of 200px. */
const SCROLLING_ROW_COUNT = 4;

/** A row and the gap after it, and what the list's bottom padding adds to them, in pixels. */
const ROW_PITCH = 48;
const LIST_END_SPACE = 14;

const restrictToVerticalAxis: Modifier = ({ transform }) => {
  return { ...transform, x: 0 };
};

function getSkill(agentSkill: AgentSkill): Skill {
  return agentSkill.skill;
}

export function SkillsTab({ agent }: ISkillsTabProps) {
  const t = useTranslations("agents");
  const router = useRouter();
  const toast = useToast();
  const dndId = useId();
  const invalidateSkills = useInvalidateSkills();
  const { activeRepo } = useActiveRepo();
  const invalidateProjectContext = useInvalidateProjectContext(activeRepo?.id ?? null);
  const { data: savedAgentSkills, isLoading: isLoadingAgentSkills, isError, refetch } = useAgentSkills(agent.id);
  const {
    data: skills,
    isLoading: isLoadingSkillList,
    isError: hasSkillListError,
    refetch: refetchSkillList,
  } = useSkills();
  const setAgentSkills = useSetAgentSkills({
    onSaved: () => {
      void invalidateSkills();
      // The Context tab's skill groups and total depend on the skills that are on.
      void invalidateProjectContext();
    },
  });
  // The skills that are on. null = no local edits; the saved list is shown.
  const [draft, setDraft] = useState<AgentSkill[] | null>(null);
  const [filterText, setFilterText] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const savedEnabledSkills = getEnabledAgentSkills(savedAgentSkills ?? []);
  const enabledSkills = draft ?? savedEnabledSkills;
  const hasChanges = draft !== null && hasAgentSkillsChanged(draft, savedEnabledSkills);
  // If the full list can't load, the agent's own links that are off are still known.
  const knownSkills: Skill[] = skills ?? (savedAgentSkills ?? []).map(getSkill);
  const assignedSkills = enabledSkills.map(getSkill);
  const unassignedSkills = getUnassignedSkills(knownSkills, enabledSkills);
  const totalCount = assignedSkills.length + unassignedSkills.length;

  const visibleAssignedSkills = filterSkills(assignedSkills, filterText);
  const visibleUnassignedSkills = filterSkills(unassignedSkills, filterText);
  // One array, so React moves a switched row instead of rebuilding it, and its switch keeps the focus.
  const rows = [
    ...visibleAssignedSkills.map((skill) => {
      return { skill, isAssigned: true };
    }),
    ...visibleUnassignedSkills.map((skill) => {
      return { skill, isAssigned: false };
    }),
  ];
  const hasNoMatches = rows.length === 0;
  // With hidden rows it would be unclear where a dropped skill lands.
  const isFiltering = filterText.trim() !== "";

  const isLoading = isLoadingAgentSkills || isLoadingSkillList;
  const isListReady = !isLoading && !isError;
  const isListVisible = isListReady && totalCount > 0;
  const hasNoSkillsAtAll = isListReady && skills !== undefined && totalCount === 0;

  const getAnnouncementValues = (skillId: UniqueIdentifier, positionId: UniqueIdentifier) => {
    const positionIndex = assignedSkills.findIndex((skill) => {
      return skill.id === positionId;
    });
    const activeSkill = assignedSkills.find((skill) => {
      return skill.id === skillId;
    });

    return { name: activeSkill?.name ?? "", position: positionIndex + 1, total: assignedSkills.length };
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      return t("skills.drag.start", getAnnouncementValues(active.id, active.id));
    },
    onDragOver: ({ active, over }) => {
      return over ? t("skills.drag.over", getAnnouncementValues(active.id, over.id)) : undefined;
    },
    onDragEnd: ({ active, over }) => {
      return t("skills.drag.end", getAnnouncementValues(active.id, over?.id ?? active.id));
    },
    onDragCancel: ({ active }) => {
      return t("skills.drag.cancel", { name: getAnnouncementValues(active.id, active.id).name });
    },
  };

  const handleRetry = () => {
    void refetch();
  };

  const handleRetrySkillList = () => {
    void refetchSkillList();
  };

  const handleFilterChange = (event: ChangeEvent<HTMLInputElement>) => {
    setFilterText(event.target.value);
  };

  const handleClearFilter = () => {
    setFilterText("");
    filterRef.current?.focus();
  };

  const handleToggle = (skill: Skill, isAssigned: boolean) => {
    setDraft(isAssigned ? appendAgentSkill(enabledSkills, skill) : removeAgentSkill(enabledSkills, skill.id));
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || over.id === active.id) {
      return;
    }

    setDraft(moveAgentSkill(enabledSkills, String(active.id), String(over.id)));
  };

  const handleSave = () => {
    setAgentSkills.mutate(
      { agentId: agent.id, input: toSetAgentSkillsInput(enabledSkills) },
      {
        onSuccess: () => {
          setDraft(null);
          toast.success(t("skills.savedToast"));
        },
      },
    );
  };

  const handleDiscard = () => {
    setDraft(null);
  };

  const handleGoToSkills = () => {
    router.push("/skills");
  };

  return (
    <div className="flex min-h-0 max-w-[720px] flex-1 flex-col">
      <div className="mb-2 flex items-center gap-2.5">
        <h2 className="text-base font-bold">{t("skills.title")}</h2>
        {isListVisible && (
          <Badge color="var(--accent-text)" bg="var(--accent-bg)">
            {t("skills.enabledCount", { enabled: enabledSkills.length, total: totalCount })}
          </Badge>
        )}
        {/* The focus ring goes on the whole field, not on the input inside it. */}
        <div className="ml-auto flex w-[200px] items-center gap-2.5 rounded-[7px] border border-border bg-bg-surface px-3 py-[5px] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent">
          <Icon.Search size={13} className="text-text-muted" />
          <input
            ref={filterRef}
            value={filterText}
            onChange={handleFilterChange}
            placeholder={t("skills.filterPlaceholder")}
            aria-label={t("skills.filterPlaceholder")}
            className="min-w-0 flex-1 border-none bg-transparent text-[12.5px] leading-[1.2] text-text-primary outline-none"
          />
        </div>
      </div>
      <div className="mb-3.5">
        <Alert variant="info">
          <p className="text-text-secondary">{isFiltering ? t("skills.orderHintFiltered") : t("skills.orderHint")}</p>
        </Alert>
      </div>

      {isLoading && (
        <div className="flex min-h-0 flex-col gap-1.5 overflow-hidden pb-5">
          {Array.from({ length: SKELETON_ROW_COUNT }, (_, index) => (
            <Skeleton key={index} height={44} style={{ flexShrink: 0 }} />
          ))}
        </div>
      )}
      {isError && <ErrorState body={t("skills.loadError")} onRetry={handleRetry} />}
      {hasNoSkillsAtAll && (
        <EmptyState
          icon="Sparkles"
          title={t("skills.noSkillsTitle")}
          body={t("skills.noSkillsBody")}
          cta={t("skills.noSkillsCta")}
          onCta={handleGoToSkills}
        />
      )}
      <NoMatches
        isShown={isListVisible && hasNoMatches}
        announcement={t("skills.noMatches")}
        title={t("skills.noMatchesTitle", { text: filterText.trim() })}
        description={t("skills.noMatchesBody")}
        clearLabel={t("skills.clearFilter")}
        onClear={handleClearFilter}
        // As high as the list was: its rows, or what is free.
        className="min-h-[200px] overflow-y-auto pb-5"
        style={{ height: totalCount * ROW_PITCH + LIST_END_SPACE }}
      />
      {isListVisible && !hasNoMatches && (
        <DndContext
          id={dndId}
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          accessibility={{ announcements, screenReaderInstructions: { draggable: t("skills.drag.instructions") } }}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={visibleAssignedSkills} strategy={verticalListSortingStrategy}>
            <ul
              // A short list is only as high as its rows; a long one keeps a minimum and scrolls.
              className={`relative m-0 flex list-none flex-col gap-1.5 overflow-y-auto p-0 pb-5 ${rows.length < SCROLLING_ROW_COUNT ? "shrink-0" : "min-h-[200px]"}`}
            >
              {rows.map(({ skill, isAssigned }) => {
                return (
                  <AgentSkillRow
                    key={skill.id}
                    skill={skill}
                    isAssigned={isAssigned}
                    canReorder={isAssigned && !isFiltering}
                    onToggle={handleToggle}
                  />
                );
              })}
            </ul>
          </SortableContext>
        </DndContext>
      )}

      {isListReady && skills === undefined && hasSkillListError && (
        <div role="alert" className="flex items-center gap-2.5 pb-5">
          <p className="text-xs text-text-muted">{t("skills.listLoadError")}</p>
          <Button kind="secondary" size="sm" icon="RefreshCw" onClick={handleRetrySkillList}>
            {t("skills.retry")}
          </Button>
        </div>
      )}

      <div className="flex shrink-0 items-center gap-2 border-t border-border pb-7 pt-3.5">
        <Button kind="primary" icon="Check" onClick={handleSave} disabled={!hasChanges || setAgentSkills.isPending}>
          {setAgentSkills.isPending ? t("skills.saving") : t("skills.save")}
        </Button>
        <Button kind="ghost" onClick={handleDiscard} disabled={!hasChanges || setAgentSkills.isPending}>
          {t("skills.discard")}
        </Button>
        <span role="status" className="ml-auto text-xs text-text-muted">
          {hasChanges && t("skills.unsavedChanges")}
        </span>
      </div>
    </div>
  );
}
