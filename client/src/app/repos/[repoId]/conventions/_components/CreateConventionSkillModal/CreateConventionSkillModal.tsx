/* CreateConventionSkillModal — merges the accepted conventions into one skill.
   Everything is editable before saving through the normal skill API. It starts
   switched off, because the body quotes repo code. */
"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, FormField, Modal, Toggle } from "@devdigest/ui";
import type { ConventionCandidate } from "@devdigest/shared";
import { SkillFormFields } from "@/app/_components/SkillFormFields";
import { CONVENTION_SKILL_DESCRIPTION, CONVENTION_SKILL_NAME } from "@/domains/conventions/constants";
import {
  buildConventionSkillBody,
  filterAcceptedConventions,
  getEvidenceFiles,
} from "@/domains/conventions/utils";
import { useCreateSkill } from "@/domains/skills/mutations";
import { skillFormSchema, type SkillFormValues } from "@/domains/skills/schemas";
import { getSkillFormErrorKeys } from "@/domains/skills/utils";
import { notify } from "@/lib/toast";

interface ICreateConventionSkillModalProps {
  repoName: string;
  /** Conventions that aren't accepted are left out. */
  conventions: ConventionCandidate[];
  onClose: () => void;
}

export function CreateConventionSkillModal({ repoName, conventions, onClose }: ICreateConventionSkillModalProps) {
  const t = useTranslations("conventions");
  const router = useRouter();
  const createSkill = useCreateSkill();
  const contentRef = useRef<HTMLDivElement>(null);
  // Fixed when the modal opens, so the body and its evidence files always match.
  const [acceptedConventions] = useState(() => {
    return filterAcceptedConventions(conventions);
  });
  const count = acceptedConventions.length;
  const [values, setValues] = useState<SkillFormValues>(() => {
    return {
      name: CONVENTION_SKILL_NAME,
      description: CONVENTION_SKILL_DESCRIPTION,
      type: "convention",
      body: buildConventionSkillBody(acceptedConventions),
    };
  });
  const [isEnabled, setIsEnabled] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);

  const errorKeys = isSubmitted ? getSkillFormErrorKeys(values) : {};

  // The kit's Modal doesn't manage focus: move it into the form, and back when the modal closes.
  useEffect(() => {
    const previouslyFocusedElement = document.activeElement;
    contentRef.current?.querySelector("input")?.focus();

    return () => {
      if (previouslyFocusedElement instanceof HTMLElement) {
        previouslyFocusedElement.focus();
      }
    };
  }, []);

  const handleChange = (patch: Partial<SkillFormValues>) => {
    setValues((currentValues) => {
      return { ...currentValues, ...patch };
    });
  };

  const handleSubmit = () => {
    setIsSubmitted(true);
    const result = skillFormSchema.safeParse(values);

    if (!result.success) {
      return;
    }

    createSkill.mutate(
      {
        ...result.data,
        source: "extracted",
        enabled: isEnabled,
        evidence_files: getEvidenceFiles(acceptedConventions),
      },
      {
        onSuccess: (skill) => {
          notify.success(t("skill.created", { name: skill.name }));
          onClose();
          router.push(`/skills/${skill.id}?tab=config`);
        },
      },
    );
  };

  return (
    <Modal
      width={760}
      title={t("skill.title")}
      subtitle={t("skill.subtitle", { count, repo: repoName })}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2.5">
          <Button kind="ghost" onClick={onClose}>
            {t("skill.cancel")}
          </Button>
          <Button kind="primary" icon="Sparkles" onClick={handleSubmit} disabled={createSkill.isPending}>
            {createSkill.isPending ? t("skill.creating") : t("skill.create")}
          </Button>
        </div>
      }
    >
      <div ref={contentRef} className="p-4 sm:p-6">
        <SkillFormFields
          values={values}
          errorKeys={errorKeys}
          onChange={handleChange}
          isBodyUnsaved={values.body.length > 0}
          bodyHeight={300}
        >
          <FormField label={t("skill.enabled")} hint={t("skill.enabledHint")}>
            <label className="inline-flex items-center">
              <span className="sr-only">{t("skill.enabled")}</span>
              <Toggle on={isEnabled} onChange={setIsEnabled} size={17} />
            </label>
          </FormField>
        </SkillFormFields>
      </div>
    </Modal>
  );
}
