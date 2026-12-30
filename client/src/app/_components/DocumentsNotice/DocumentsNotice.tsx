/* DocumentsNotice — the two states without a list of documents: the repository isn't
   cloned yet, or nothing in it matches the search pattern. */
"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@devdigest/ui";
import { ResyncButton } from "../ResyncButton";
import { SearchPatternList } from "../SearchPatternList";

interface IDocumentsNoticeProps {
  repoId: string;
  isCloned: boolean;
  searchPattern: string;
}

export function DocumentsNotice({ repoId, isCloned, searchPattern }: IDocumentsNoticeProps) {
  const t = useTranslations("context");

  if (!isCloned) {
    return <EmptyState icon="Folder" title={t("list.notCloned.title")} body={t("list.notCloned.body")} />;
  }

  return (
    <EmptyState
      icon="Folder"
      title={t("list.empty.title")}
      // The kit's `cta` button always has a plus icon, so the button is part of the body.
      body={
        <div className="flex flex-col items-center gap-3">
          <span>{t("list.empty.body")}</span>
          <SearchPatternList searchPattern={searchPattern} className="text-[12px]" />
          <span>{t("page.searchPatternsSetting")}</span>
          <ResyncButton repoId={repoId} />
        </div>
      }
    />
  );
}
