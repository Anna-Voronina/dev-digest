import { describe, it, expect } from "vitest";
import type { AgentSkill, Skill } from "@devdigest/shared";
import {
  appendAgentSkill,
  getEnabledAgentSkills,
  getUnassignedSkills,
  hasAgentSkillsChanged,
  moveAgentSkill,
  removeAgentSkill,
  toSetAgentSkillsInput,
} from "./utils";

function buildSkill(id: string, enabled = true): Skill {
  return { id, name: id, description: "", type: "custom", source: "manual", body: "", enabled, version: 1, injection_check: { status: "clean", findings: [] } };
}

const LIST: AgentSkill[] = [
  { order: 0, enabled: true, skill: buildSkill("first") },
  { order: 1, enabled: false, skill: buildSkill("second") },
  { order: 2, enabled: true, skill: buildSkill("third", false) },
];

function getIds(agentSkills: AgentSkill[]): string[] {
  return agentSkills.map((agentSkill) => {
    return agentSkill.skill.id;
  });
}

describe("agent skill draft utils", () => {
  it("keeps only the skills that are on, renumbered", () => {
    const enabledSkills = getEnabledAgentSkills(LIST);

    expect(getIds(enabledSkills)).toEqual(["first", "third"]);
    expect(enabledSkills.map((agentSkill) => agentSkill.order)).toEqual([0, 1]);
  });

  it("moves a skill to another one's place, in both directions, and renumbers the order", () => {
    const movedUp = moveAgentSkill(LIST, "third", "first");

    expect(getIds(movedUp)).toEqual(["third", "first", "second"]);
    expect(movedUp.map((agentSkill) => agentSkill.order)).toEqual([0, 1, 2]);
    expect(getIds(moveAgentSkill(LIST, "first", "third"))).toEqual(["second", "third", "first"]);
  });

  it("leaves the list as it is when there is nothing to move", () => {
    expect(moveAgentSkill(LIST, "first", "first")).toBe(LIST);
    expect(moveAgentSkill(LIST, "unknown", "first")).toBe(LIST);
    expect(moveAgentSkill(LIST, "first", "unknown")).toBe(LIST);
  });

  it("removes and appends", () => {
    expect(getIds(removeAgentSkill(LIST, "first"))).toEqual(["second", "third"]);

    const appended = appendAgentSkill(LIST, buildSkill("fourth"));

    expect(appended[3]).toMatchObject({ order: 3, enabled: true });
  });

  it("lists unassigned skills", () => {
    const skills = [buildSkill("first"), buildSkill("other")];

    const unassignedIds = getUnassignedSkills(skills, LIST).map((skill) => {
      return skill.id;
    });

    expect(unassignedIds).toEqual(["other"]);
  });

  it("detects changes in order and switches", () => {
    expect(hasAgentSkillsChanged(LIST, LIST)).toBe(false);
    expect(hasAgentSkillsChanged(moveAgentSkill(LIST, "first", "second"), LIST)).toBe(true);
    expect(hasAgentSkillsChanged([{ ...LIST[0]!, enabled: false }, ...LIST.slice(1)], LIST)).toBe(true);
    expect(hasAgentSkillsChanged(LIST.slice(1), LIST)).toBe(true);
  });

  it("builds the PUT body in list order", () => {
    expect(toSetAgentSkillsInput(LIST)).toEqual({
      skills: [
        { skill_id: "first", enabled: true },
        { skill_id: "second", enabled: false },
        { skill_id: "third", enabled: true },
      ],
    });
  });
});
