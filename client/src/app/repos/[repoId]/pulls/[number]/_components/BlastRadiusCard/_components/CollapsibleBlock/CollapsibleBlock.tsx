/* CollapsibleBlock — a bordered block of the card that starts closed: a header with
   an icon, a title and a count, then its content and an optional note below it. */
"use client";

import React from "react";
import { Badge, Icon, type IconName } from "@devdigest/ui";
import { BLAST_HEADER_CLASSES } from "@/domains/blast/constants";

interface ICollapsibleBlockProps {
  icon: IconName;
  title: string;
  /** Left out until it is known. */
  count?: number;
  /** A note at the bottom of the open block. */
  note?: string | false;
  children: React.ReactNode;
}

export function CollapsibleBlock({ icon, title, count, note, children }: ICollapsibleBlockProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const TitleIcon = Icon[icon];

  return (
    <div className="rounded-md border border-border">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((wasOpen) => !wasOpen)}
        className={isOpen ? BLAST_HEADER_CLASSES.open : BLAST_HEADER_CLASSES.closed}
      >
        <TitleIcon aria-hidden="true" size={14} className="shrink-0 text-text-muted" />
        <span className="min-w-0 text-[13px] font-semibold text-text-primary">{title}</span>
        {count !== undefined && <Badge>{count}</Badge>}
        <Icon.ChevronDown
          aria-hidden="true"
          size={15}
          className={`ml-auto shrink-0 text-text-muted transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen && (
        <div className="border-t border-border">
          {children}

          {note && (
            <p className="m-0 flex items-start gap-1.5 rounded-b-md border-t border-border bg-bg-surface px-3 py-2 text-xs text-text-muted">
              <Icon.Info aria-hidden="true" size={13} className="mt-0.5 shrink-0" />
              {note}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
