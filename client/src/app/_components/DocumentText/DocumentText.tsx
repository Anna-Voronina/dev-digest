/* DocumentText — one repository document, as formatted Markdown or raw text, with its own loading,
   error, "too large" and "empty" states. */
"use client";

import { useTranslations } from "next-intl";
import type { ProjectDocument } from "@devdigest/shared";
import { ErrorState, Markdown } from "@devdigest/ui";
import { DocumentTextSkeleton } from "@/app/_components/DocumentTextSkeleton";
import { useDocumentText } from "@/domains/project-context/queries";
import type { DocumentViewType } from "@/domains/project-context/constants";
import { resolveDocumentLink } from "@/domains/project-context/utils";
import { useActiveRepo } from "@/lib/repo-context";
import { RawDocumentText } from "./_components/RawDocumentText";

interface IDocumentTextProps {
  repoId: string;
  document: ProjectDocument;
  view: DocumentViewType;
}

export function DocumentText({ repoId, document, view }: IDocumentTextProps) {
  const t = useTranslations("context");
  const { repos } = useActiveRepo();
  const textQuery = useDocumentText(repoId, document.path, { isEnabled: document.problem === null });

  const repo = repos.find((candidate) => {
    return candidate.id === repoId;
  });
  // Relative links lead nowhere inside the app, so they open the file on GitHub.
  const resolveLink = repo
    ? (href: string) => {
        return resolveDocumentLink({
          repoFullName: repo.full_name,
          branch: repo.default_branch,
          path: document.path,
          href,
        });
      }
    : undefined;
  const text = textQuery.data?.text;

  if (document.problem === "too_large" || text === null) {
    return <p className="text-[13px] text-text-muted">{t("document.tooLarge")}</p>;
  }

  if (document.problem === "empty" || (text !== undefined && text.trim() === "")) {
    return <p className="text-[13px] text-text-muted">{t("document.isEmpty")}</p>;
  }

  // A failed reload keeps the text that is shown.
  if (text === undefined && textQuery.isError) {
    return (
      <ErrorState
        title={t("document.loadError")}
        onRetry={() => {
          void textQuery.refetch();
        }}
      />
    );
  }

  if (text === undefined) {
    return (
      <div role="status" className="relative">
        <span className="sr-only">{t("document.loading")}</span>
        <DocumentTextSkeleton />
      </div>
    );
  }

  if (view === "raw") {
    return <RawDocumentText text={text} />;
  }

  return (
    <Markdown variant="document" resolveLink={resolveLink}>
      {text}
    </Markdown>
  );
}
