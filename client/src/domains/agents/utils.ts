import type { AgentSkill, SetAgentSkillsInput, Skill } from "@devdigest/shared";

/** The skills switched on for the agent, in prompt order. Links that are off are left out. */
export function getEnabledAgentSkills(agentSkills: AgentSkill[]): AgentSkill[] {
  const enabledSkills = agentSkills.filter((agentSkill) => {
    return agentSkill.enabled;
  });

  return renumberAgentSkills(enabledSkills);
}

/** A copy of the list with one skill moved to the place of another. */
export function moveAgentSkill(agentSkills: AgentSkill[], skillId: string, targetSkillId: string): AgentSkill[] {
  const fromIndex = findAgentSkillIndex(agentSkills, skillId);
  const toIndex = findAgentSkillIndex(agentSkills, targetSkillId);
  const movedSkill = agentSkills[fromIndex];

  if (!movedSkill || toIndex === -1 || fromIndex === toIndex) {
    return agentSkills;
  }

  const reordered = [...agentSkills];
  reordered.splice(fromIndex, 1);
  reordered.splice(toIndex, 0, movedSkill);

  return renumberAgentSkills(reordered);
}

export function removeAgentSkill(agentSkills: AgentSkill[], skillId: string): AgentSkill[] {
  const remaining = agentSkills.filter((agentSkill) => {
    return agentSkill.skill.id !== skillId;
  });

  return renumberAgentSkills(remaining);
}

/** Appends the skill, enabled for this agent. */
export function appendAgentSkill(agentSkills: AgentSkill[], skill: Skill): AgentSkill[] {
  return [...agentSkills, { order: agentSkills.length, enabled: true, skill }];
}

/** Skills not yet assigned to the agent, in their original order. */
export function getUnassignedSkills<TSkill extends Skill>(skills: TSkill[], agentSkills: AgentSkill[]): TSkill[] {
  const assignedIds = new Set(
    agentSkills.map((agentSkill) => {
      return agentSkill.skill.id;
    }),
  );

  return skills.filter((skill) => {
    return !assignedIds.has(skill.id);
  });
}

/** True when the two lists differ in skills, order or per-agent switches. */
export function hasAgentSkillsChanged(draft: AgentSkill[], saved: AgentSkill[]): boolean {
  if (draft.length !== saved.length) {
    return true;
  }

  return draft.some((agentSkill, index) => {
    const savedSkill = saved[index];

    return !savedSkill || savedSkill.skill.id !== agentSkill.skill.id || savedSkill.enabled !== agentSkill.enabled;
  });
}

/** The PUT body: the full list, array index = prompt order. */
export function toSetAgentSkillsInput(agentSkills: AgentSkill[]): SetAgentSkillsInput {
  return {
    skills: agentSkills.map((agentSkill) => {
      return { skill_id: agentSkill.skill.id, enabled: agentSkill.enabled };
    }),
  };
}

function findAgentSkillIndex(agentSkills: AgentSkill[], skillId: string): number {
  return agentSkills.findIndex((agentSkill) => {
    return agentSkill.skill.id === skillId;
  });
}

function renumberAgentSkills(agentSkills: AgentSkill[]): AgentSkill[] {
  return agentSkills.map((agentSkill, index) => {
    return { ...agentSkill, order: index };
  });
}
