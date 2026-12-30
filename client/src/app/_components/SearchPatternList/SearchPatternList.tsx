/* SearchPatternList — the globs of the search pattern, one per line. */
"use client";

import { useTranslations } from "next-intl";
import { splitSearchPattern } from "@/domains/project-context/utils";

interface ISearchPatternListProps {
  searchPattern: string;
  /** Text size and color, which differ between the places that show the list. */
  className: string;
}

export function SearchPatternList({ searchPattern, className }: ISearchPatternListProps) {
  const t = useTranslations("context");
  const globs = splitSearchPattern(searchPattern);

  return (
    // Safari drops the list semantics of a list without bullets, unless the role says it.
    <ul
      role="list"
      aria-label={t("page.searchPatterns")}
      className={`mono m-0 list-none p-0 [overflow-wrap:anywhere] ${className}`}
    >
      {globs.map((glob, index) => {
        // The setting can name a glob twice, and the list never changes its order.
        return <li key={`${index}:${glob}`}>{glob}</li>;
      })}
    </ul>
  );
}
