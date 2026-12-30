/* SearchPatternsInfo — the info button next to the page's title, with a small dropdown that
   says which files are searched and where that is set. */
"use client";

import { useEffect, useId, useRef, useState, type FocusEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import { SearchPatternList } from "@/app/_components/SearchPatternList";

interface ISearchPatternsInfoProps {
  searchPattern: string;
}

export function SearchPatternsInfo({ searchPattern }: ISearchPatternsInfoProps) {
  const t = useTranslations("context");
  const [isOpen, setIsOpen] = useState(false);
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }

      setIsOpen(false);
      buttonRef.current?.focus();
    };

    // On `click`, not `mousedown`: by now the clicked element has the focus, if it takes it.
    const handleClick = (event: MouseEvent) => {
      if (containerRef.current?.contains(event.target as Node)) {
        return;
      }

      setIsOpen(false);

      // A click on a field or another button keeps the focus it got.
      if (document.activeElement === document.body) {
        buttonRef.current?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("click", handleClick, true);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("click", handleClick, true);
    };
  }, [isOpen]);

  const handleToggle = () => {
    // Not every browser focuses a clicked button, and Tab and Escape start from it.
    buttonRef.current?.focus();
    setIsOpen((wasOpen) => !wasOpen);
  };

  // Tabbing away closes it too.
  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} onBlur={handleBlur} className="flex">
      <button
        ref={buttonRef}
        type="button"
        onClick={handleToggle}
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        aria-label={t("page.searchPatterns")}
        title={t("page.searchPatterns")}
        className="flex h-5 w-5 items-center justify-center rounded border-none bg-transparent p-0 text-text-muted hover:bg-bg-hover hover:text-text-primary"
      >
        <Icon.Info size={13} />
      </button>

      {isOpen && (
        // Placed against the title row, so it opens over the list and stays inside the column.
        <div
          id={panelId}
          className="absolute left-0 top-full z-40 mt-1.5 flex max-h-[60vh] w-full max-w-[280px] flex-col gap-2 overflow-auto rounded-[9px] border border-border-strong bg-bg-elevated p-3 shadow-[var(--shadow-modal)]"
        >
          <p className="text-xs font-semibold text-text-primary">{t("page.searchPatterns")}</p>
          <SearchPatternList searchPattern={searchPattern} className="text-xs text-text-secondary" />
          <p className="text-[11.5px] text-text-muted [overflow-wrap:anywhere]">{t("page.searchPatternsSetting")}</p>
        </div>
      )}
    </div>
  );
}
