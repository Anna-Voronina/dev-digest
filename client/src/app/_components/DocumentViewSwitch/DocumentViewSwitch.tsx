/* DocumentViewSwitch — "Preview" or "Raw" for a document's text. */
"use client";

import { useTranslations } from "next-intl";
import { DOCUMENT_VIEW_LABEL_KEYS, DOCUMENT_VIEWS } from "@/domains/project-context/constants";
import type { DocumentViewType } from "@/domains/project-context/types";

interface IDocumentViewSwitchProps {
  view: DocumentViewType;
  onChange: (nextView: DocumentViewType) => void;
}

export function DocumentViewSwitch({ view, onChange }: IDocumentViewSwitchProps) {
  const t = useTranslations("context");

  return (
    // Plain buttons: the kit's `Button` paints a hover background, so both parts would look alike.
    <div role="group" aria-label={t("document.view.label")} className="flex overflow-hidden rounded-[7px] border border-border">
      {DOCUMENT_VIEWS.map((option) => {
        const isSelected = option === view;

        return (
          <button
            key={option}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onChange(option)}
            // The focus ring is inside the part, so the frame doesn't clip it.
            className={`h-[31px] border-0 border-l border-border px-2.5 text-[12.5px] font-medium leading-tight first:border-l-0 focus-visible:-outline-offset-2 ${
              isSelected ? "bg-bg-hover text-text-primary" : "bg-transparent text-text-secondary hover:text-text-primary"
            }`}
          >
            {t(DOCUMENT_VIEW_LABEL_KEYS[option])}
          </button>
        );
      })}
    </div>
  );
}
