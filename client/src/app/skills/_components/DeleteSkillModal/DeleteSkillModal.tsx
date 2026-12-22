/* DeleteSkillModal — asks to confirm, then deletes the skill and removes it
   from every agent. It can't be closed while deleting: the toast and `onDeleted`
   only run while it's mounted. Used by the skill card and the editor's Config tab. */
"use client";

import { useTranslations } from "next-intl";
import { Button, Modal } from "@devdigest/ui";
import type { Skill } from "@devdigest/shared";
import { useInvalidateAgentSkills } from "@/domains/agents/queries";
import { useDeleteSkill } from "@/domains/skills/mutations";
import { useToast } from "@/lib/toast";

interface IDeleteSkillModalProps {
  skill: Skill;
  onClose: () => void;
  /** Runs after the skill is deleted, e.g. to leave its page. */
  onDeleted?: () => void;
}

export function DeleteSkillModal({ skill, onClose, onDeleted }: IDeleteSkillModalProps) {
  const t = useTranslations("skills");
  const toast = useToast();
  const invalidateAgentSkills = useInvalidateAgentSkills();
  const deleteSkill = useDeleteSkill({ onChanged: invalidateAgentSkills });

  const handleConfirm = () => {
    deleteSkill.mutate(skill.id, {
      onSuccess: () => {
        toast.success(t("config.deletedToast"));
        onClose();
        onDeleted?.();
      },
    });
  };

  return (
    <Modal
      width={440}
      title={t("config.deleteConfirmTitle", { name: skill.name })}
      subtitle={t("config.dangerBody")}
      onClose={deleteSkill.isPending ? undefined : onClose}
      footer={
        <div className="flex justify-end gap-2.5">
          <Button kind="ghost" onClick={onClose} disabled={deleteSkill.isPending}>
            {t("config.cancel")}
          </Button>
          <Button kind="danger" icon="Trash" onClick={handleConfirm} disabled={deleteSkill.isPending}>
            {deleteSkill.isPending ? t("config.deleting") : t("config.deleteConfirm")}
          </Button>
        </div>
      }
    />
  );
}
