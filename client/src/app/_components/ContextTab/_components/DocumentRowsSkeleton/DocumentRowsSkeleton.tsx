/* DocumentRowsSkeleton — the loading shape of a Context tab's rows. */
"use client";

import { useTranslations } from "next-intl";
import { Skeleton } from "@devdigest/ui";

const ROW_COUNT = 8;

/** The height of a document's row, in pixels. */
const ROW_HEIGHT = 46;

interface IDocumentRowsSkeletonProps {
  /** Space around the rows, which differs between the places that show them. */
  className: string;
}

export function DocumentRowsSkeleton({ className }: IDocumentRowsSkeletonProps) {
  const t = useTranslations("context");

  return (
    <div role="status" className={`relative flex flex-col gap-3 ${className}`}>
      <span className="sr-only">{t("list.loading")}</span>
      {Array.from({ length: ROW_COUNT }, (_, index) => {
        return <Skeleton key={index} height={ROW_HEIGHT} style={{ borderRadius: 7, flexShrink: 0 }} />;
      })}
    </div>
  );
}
