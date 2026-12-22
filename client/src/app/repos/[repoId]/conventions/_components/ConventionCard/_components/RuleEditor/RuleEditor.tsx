/* RuleEditor — edit a convention's rule in place, with Save and Cancel
   stacked to the right of the field. Ctrl/Cmd+Enter
   saves, Escape cancels. It stays open with the user's text when saving fails. */
"use client";

import { useState, type ChangeEvent, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { CONVENTION_RULE_MAX } from "@/domains/conventions/constants";
import { normalizeRule } from "@/domains/conventions/utils";

interface IRuleEditorProps {
  rule: string;
  isSaving: boolean;
  /** Saving is blocked, e.g. during a scan. */
  isLocked: boolean;
  onSave: (rule: string) => void;
  onCancel: () => void;
}

export function RuleEditor({ rule, isSaving, isLocked, onSave, onCancel }: IRuleEditorProps) {
  const t = useTranslations("conventions");
  const [draft, setDraft] = useState(rule);

  const normalizedDraft = normalizeRule(draft);
  const canSave = normalizedDraft.length > 0 && !isSaving && !isLocked;

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setDraft(event.target.value);
  };

  const handleSave = () => {
    if (!canSave) {
      return;
    }

    if (normalizedDraft === rule) {
      onCancel();

      return;
    }

    onSave(normalizedDraft);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Escape" && !isSaving) {
      onCancel();
    }

    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      handleSave();
    }
  };

  return (
    <div className="flex flex-wrap items-start gap-3">
      <div className="min-w-0 flex-1 basis-[260px]">
        {/* The user just asked to edit, so the focus belongs here. The minimum
            height keeps two lines visible when resized, and matches the buttons. */}
        <textarea
          autoFocus
          value={draft}
          rows={2}
          maxLength={CONVENTION_RULE_MAX}
          readOnly={isSaving}
          aria-label={t("card.ruleLabel")}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          className="min-h-[62px] w-full resize-y rounded-[7px] border border-border-strong bg-bg-surface px-2.5 py-2 text-sm font-semibold leading-[1.4] text-text-primary"
        />
        <div className="tnum mt-1 text-right text-[11px] text-text-muted">
          {draft.length}/{CONVENTION_RULE_MAX}
        </div>
      </div>
      {/* Stacked, the two buttons are about as tall as the 2-line field and leave it more width. */}
      <div className="flex w-24 shrink-0 flex-col gap-2">
        <Button type="button" kind="primary" size="sm" icon="Check" full disabled={!canSave} onClick={handleSave}>
          {isSaving ? t("card.saving") : t("card.save")}
        </Button>
        <Button type="button" kind="ghost" size="sm" icon="X" full disabled={isSaving} onClick={onCancel}>
          {t("card.cancel")}
        </Button>
      </div>
    </div>
  );
}
