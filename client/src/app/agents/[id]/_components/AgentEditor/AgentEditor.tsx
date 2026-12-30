/* AgentEditor — agent editor tabs: Config (model + system prompt), Skills
   (assigned skills, in prompt order) and Context (attached documents). Later
   milestones add Evals/Stats/CI. Tab state still lives in ?tab= for
   forward-compatibility. Inactive tabs are hidden, not removed, so unsaved
   edits survive a tab switch; Context mounts on its first visit. Skills and
   Context are keyed by agent, so a draft never moves to another agent. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Tabs } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { ContextTab } from "@/app/_components/ContextTab";
import { ConfigTab } from "./_components/ConfigTab";
import { SkillsTab } from "./_components/SkillsTab";
import { TABS } from "./constants";
import { s } from "./styles";

export function AgentEditor({ agent, tab, onTab }: { agent: Agent; tab: string; onTab: (t: string) => void }) {
  const t = useTranslations("agents");
  const tabs = TABS.map((tb) => ({ key: tb.key, label: t(tb.labelKey), icon: tb.icon }));
  const isListTab = tab === "skills" || tab === "context";

  return (
    <div style={isListTab ? { ...s.wrap, ...s.listWrap } : s.wrap}>
      <div style={s.tabsBar}>
        <Tabs tabs={tabs} value={tab} onChange={onTab} pad="0 24px" />
      </div>
      <div style={isListTab ? s.listBody : s.body}>
        <div hidden={tab !== "config"}>
          <ConfigTab agent={agent} />
        </div>
        <div hidden={tab !== "skills"} className={tab === "skills" ? "flex min-h-0 flex-1 flex-col" : undefined}>
          <SkillsTab key={agent.id} agent={agent} />
        </div>
        <ContextTab
          key={agent.id}
          isActive={tab === "context"}
          owner={{ kind: "agent", id: agent.id, strategy: agent.strategy }}
        />
      </div>
    </div>
  );
}
