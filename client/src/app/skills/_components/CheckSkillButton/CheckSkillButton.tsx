/* CheckSkillButton — runs the injection check on a saved skill. A pass unlocks
   the Enabled switch but doesn't turn it on. All buttons of a skill are busy
   while it's being checked. A failed request shows the global error toast. */
"use client";

import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { Skill } from "@devdigest/shared";
import { useInvalidateAgentSkills } from "@/domains/agents/queries";
import { useCheckSkillInjection, useIsCheckingSkill } from "@/domains/skills/mutations";
import { useToast } from "@/lib/toast";

interface ICheckSkillButtonProps {
  skill: Skill;
  /** `ghost` where the button is secondary, e.g. on a card. */
  kind?: "secondary" | "ghost";
}

export function CheckSkillButton({ skill, kind = "secondary" }: ICheckSkillButtonProps) {
  const t = useTranslations("skills");
  const toast = useToast();
  const invalidateAgentSkills = useInvalidateAgentSkills();
  const checkSkill = useCheckSkillInjection(skill.id, { onChanged: invalidateAgentSkills });
  const isChecking = useIsCheckingSkill(skill.id);
  const label = skill.injection_check.status === "unchecked" ? t("injection.checkNow") : t("injection.checkAgain");

  const handleCheck = async () => {
    let checkedSkill: Skill;

    try {
      // Awaited, because a mutate() callback is dropped when the button unmounts, e.g. on a tab switch.
      checkedSkill = await checkSkill.mutateAsync();
    } catch {
      return;
    }

    if (checkedSkill.injection_check.status === "clean") {
      toast.success(t("injection.passedToast", { name: checkedSkill.name }));

      return;
    }

    toast.error(t("injection.flaggedToast", { name: checkedSkill.name }));
  };

  return (
    <Button
      kind={kind}
      size="sm"
      icon="Shield"
      onClick={handleCheck}
      disabled={isChecking}
      aria-label={t("injection.checkLabel", { action: label, name: skill.name })}
    >
      {isChecking ? t("injection.checking") : label}
    </Button>
  );
}
