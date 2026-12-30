/* ExpandableList — a list that shows its first items, with a button for the rest. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";

interface IExpandableListProps {
  /** How many items show before the rest is asked for. */
  limit: number;
  /** The list's name for screen readers. */
  label: string;
  className: string;
  /** The `li` elements. */
  children: React.ReactElement[];
}

export function ExpandableList({ limit, label, className, children }: IExpandableListProps) {
  const t = useTranslations("blast");
  const [isExpanded, setIsExpanded] = React.useState(false);
  const hiddenCount = children.length - limit;

  return (
    <>
      <ul aria-label={label} className={className}>
        {isExpanded ? children : children.slice(0, limit)}
      </ul>

      {hiddenCount > 0 && (
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((wasExpanded) => !wasExpanded)}
          className="self-start rounded text-xs text-accent-text hover:underline focus-visible:underline"
        >
          {isExpanded ? t("list.fewer") : t("list.more", { count: hiddenCount })}
        </button>
      )}
    </>
  );
}
