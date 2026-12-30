/* ConfigTab — edit a skill: global Enabled switch (saved at once, locked until the
   skill passes the injection check), name,
   directive description, type and Markdown body (saved with "Save skill"),
   plus the danger zone to delete it. The parent remounts it per skill. */
"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge, Button, FormField, TextInput, Toggle } from "@devdigest/ui";
import type { Skill, UpdateSkillInput } from "@devdigest/shared";
import { SKILL_VERSION_NOTE_MAX } from "@/domains/skills/constants";
import { useIsSavingSkillText, useUpdateSkill } from "@/domains/skills/mutations";
import { skillFormSchema, type SkillFormValues } from "@/domains/skills/schemas";
import {
  canEnableSkill,
  getChangedSkillFields,
  getSkillFormErrorKeys,
  isSkillFormValid,
  toSkillFormValues,
} from "@/domains/skills/utils";
import { useToast } from "@/lib/toast";
import { SkillFormFields } from "@/app/_components/SkillFormFields";
import { CheckSkillButton } from "@/app/skills/_components/CheckSkillButton";
import { DeleteSkillModal } from "@/app/skills/_components/DeleteSkillModal";
import { useInvalidateSkillUsers } from "@/app/skills/_components/useInvalidateSkillUsers";

interface IConfigTabProps {
  skill: Skill;
}

export function ConfigTab({ skill }: IConfigTabProps) {
  const t = useTranslations("skills");
  const router = useRouter();
  const toast = useToast();
  const invalidateSkillUsers = useInvalidateSkillUsers();
  const saveSkill = useUpdateSkill({ onChanged: invalidateSkillUsers });
  const toggleSkill = useUpdateSkill({ onChanged: invalidateSkillUsers });
  const [values, setValues] = useState<SkillFormValues>(() => {
    return toSkillFormValues(skill);
  });
  const [formSkill, setFormSkill] = useState(skill);
  const [versionNote, setVersionNote] = useState("");
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);

  const isSaving = useIsSavingSkillText(skill.id);

  // The skill changed outside this form, e.g. a save finished after a tab switch: follow it, but keep unsaved edits.
  if (skill !== formSkill) {
    setFormSkill(skill);

    if (Object.keys(getChangedSkillFields(formSkill, values)).length === 0) {
      setValues(toSkillFormValues(skill));
    }
  }

  const injectionStatus = skill.injection_check.status;
  const isBodyChanged = values.body !== skill.body;
  const isDirty = Object.keys(getChangedSkillFields(skill, values)).length > 0;
  // Save stays disabled while the form is invalid, so errors show as soon as a field changes.
  const errorKeys = isDirty ? getSkillFormErrorKeys(values) : {};
  const canSave = isDirty && isSkillFormValid(values) && !isSaving;

  const handleChange = (patch: Partial<SkillFormValues>) => {
    setValues((currentValues) => {
      return { ...currentValues, ...patch };
    });
  };

  const handleToggleEnabled = (enabled: boolean) => {
    toggleSkill.mutate({ id: skill.id, patch: { enabled } });
  };

  const handleSave = () => {
    const result = skillFormSchema.safeParse(values);

    if (!result.success) {
      return;
    }

    const patch: UpdateSkillInput = getChangedSkillFields(skill, result.data);

    if (Object.keys(patch).length === 0) {
      setValues(toSkillFormValues(skill));

      return;
    }

    const trimmedNote = versionNote.trim();

    if (isBodyChanged && trimmedNote) {
      patch.version_note = trimmedNote;
    }

    saveSkill.mutate(
      { id: skill.id, patch },
      {
        onSuccess: (savedSkill) => {
          setValues(toSkillFormValues(savedSkill));
          setVersionNote("");
          toast.success(t("config.savedToast", { version: savedSkill.version }));
        },
      },
    );
  };

  const handleCancel = () => {
    setValues(toSkillFormValues(skill));
    setVersionNote("");
  };

  const handleOpenDelete = () => {
    setIsDeleteOpen(true);
  };

  const handleCloseDelete = () => {
    setIsDeleteOpen(false);
  };

  const handleDeleted = () => {
    router.push("/skills");
  };

  const renderBold = (chunks: ReactNode) => {
    return <b className="font-semibold text-text-secondary">{chunks}</b>;
  };

  return (
    <div className="max-w-[760px]">
      <div className="mb-5 flex items-center gap-2.5">
        <h2 className="text-base font-bold">{t("config.title")}</h2>
        <Badge color="var(--text-secondary)" icon="GitCommit">
          {t("detail.version", { version: skill.version })}
        </Badge>
        <div className="ml-auto flex items-center gap-3">
          {/* The warning panel above the tabs has the same button for a skill that didn't pass. */}
          {injectionStatus === "clean" && <CheckSkillButton skill={skill} />}
          <label className="flex items-center gap-2 text-[13px] text-text-secondary">
            {t("config.enabled")}
            <Toggle
              on={skill.enabled}
              onChange={handleToggleEnabled}
              size={16}
              disabled={!canEnableSkill(skill)}
              title={injectionStatus === "clean" ? undefined : t(`injection.lockedTitle.${injectionStatus}`)}
            />
          </label>
        </div>
      </div>

      {/* Locked while saving: the answer replaces the values, so text typed meanwhile would be lost. */}
      <fieldset disabled={isSaving} className={`m-0 min-w-0 border-0 p-0 ${isSaving ? "opacity-60" : ""}`}>
        <SkillFormFields
          values={values}
          errorKeys={errorKeys}
          onChange={handleChange}
          isBodyUnsaved={isBodyChanged}
        />

        {isBodyChanged && (
          <FormField label={t("config.versionNote")} hint={t("config.versionNoteHint")}>
            <TextInput
              value={versionNote}
              onChange={setVersionNote}
              placeholder={t("config.versionNotePlaceholder")}
              aria-label={t("config.versionNote")}
              maxLength={SKILL_VERSION_NOTE_MAX}
            />
          </FormField>
        )}
      </fieldset>

      <div className="mt-2 flex items-center gap-2">
        <Button kind="primary" icon="Check" onClick={handleSave} disabled={!canSave}>
          {isSaving ? t("config.saving") : t("config.save")}
        </Button>
        <Button kind="ghost" onClick={handleCancel} disabled={!isDirty || isSaving}>
          {t("config.cancel")}
        </Button>
        <span className="ml-auto text-xs text-text-muted">
          {t.rich("config.nextVersion", { version: skill.version + 1, b: renderBold })}
        </span>
      </div>

      <div className="mt-6 flex items-center gap-3 border-t border-border pt-4">
        <div className="flex-1">
          <div className="text-[13px] font-semibold text-crit">{t("config.dangerTitle")}</div>
          <div className="mt-0.5 text-xs text-text-muted">{t("config.dangerBody")}</div>
        </div>
        <Button kind="danger" size="sm" icon="Trash" onClick={handleOpenDelete}>
          {t("config.delete")}
        </Button>
      </div>

      {isDeleteOpen && (
        <DeleteSkillModal skill={skill} onClose={handleCloseDelete} onDeleted={handleDeleted} />
      )}
    </div>
  );
}
