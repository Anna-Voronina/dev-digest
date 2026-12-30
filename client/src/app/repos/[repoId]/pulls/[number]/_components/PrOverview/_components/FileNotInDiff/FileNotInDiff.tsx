/* FileNotInDiff — shown under a clicked item of the brief whose file isn't among the
   PR's files. Screen readers are told by the Overview's status line. */
"use client";

import { useTranslations } from "next-intl";

interface IFileNotInDiffProps {
  /** The file on GitHub; null without a known commit or repository. */
  url: string | null;
}

export function FileNotInDiff({ url }: IFileNotInDiffProps) {
  const t = useTranslations("brief.notInDiff");

  return (
    <p className="m-0 mt-1 flex flex-wrap items-center gap-x-2 text-xs text-warn">
      <span>{t("text")}</span>
      {url && (
        // The kit's `a` rule wins over color and underline classes without `!`.
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-accent-text! underline!">
          {t("openOnGitHub")}
        </a>
      )}
    </p>
  );
}
