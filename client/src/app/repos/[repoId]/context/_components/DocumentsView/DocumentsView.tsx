/* /repos/:repoId/context — the repository's Markdown documents: the list on the
   left, the selected document (kept in ?doc=) on the right. Without a local copy
   or without documents, a notice takes the place of both columns. */
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { DocumentsNotice } from "@/app/_components/DocumentsNotice";
import { ResyncError } from "@/app/_components/ResyncError";
import { AppShell } from "@/components/app-shell";
import { RepoNotFound } from "@/components/repo-not-found";
import { useSelectedDocument } from "@/domains/project-context/hooks/useSelectedDocument";
import { useDocuments } from "@/domains/project-context/queries";
import type { DocumentViewType } from "@/domains/project-context/constants";
import { useActiveRepo, useRepoNotFound } from "@/lib/repo-context";
import { CommitLabel } from "./_components/CommitLabel";
import { DocumentList } from "./_components/DocumentList";
import { DocumentPreview } from "./_components/DocumentPreview";
import { DocumentSkeleton } from "./_components/DocumentSkeleton";

interface IDocumentsViewProps {
  repoId: string;
}

export function DocumentsView({ repoId }: IDocumentsViewProps) {
  const t = useTranslations("context");
  const { activeRepo } = useActiveRepo();
  const isRepoNotFound = useRepoNotFound(repoId);
  const { data: overview, isError, refetch } = useDocuments(repoId);
  const { selectedDocument, selectDocument } = useSelectedDocument(overview?.documents ?? []);

  // Kept here, so it stays when another document is opened.
  const [documentView, setDocumentView] = useState<DocumentViewType>("preview");

  // A failed reload keeps the list that is shown.
  const hasLoadError = overview === undefined && isError;
  const isLoading = overview === undefined && !isError;
  const hasNoDocuments = overview !== undefined && overview.documents.length === 0;

  const repoCrumbs = activeRepo ? [{ label: activeRepo.full_name, mono: true }] : [];
  const crumb = [...repoCrumbs, { label: t("page.title") }];

  const handleRetry = () => {
    void refetch();
  };

  if (isRepoNotFound) {
    return (
      <AppShell crumb={crumb}>
        <RepoNotFound />
      </AppShell>
    );
  }

  if (hasNoDocuments) {
    return (
      <AppShell crumb={crumb}>
        <div className="relative h-[calc(100vh-52px)] overflow-auto">
          <div className="flex flex-col gap-2 px-6 pt-4">
            <h1 className="text-[11px] font-bold uppercase tracking-wider text-text-muted">{t("page.title")}</h1>
            {overview.is_cloned && <CommitLabel commit={overview.commit} />}
            <ResyncError repoId={repoId} />
          </div>
          <DocumentsNotice repoId={repoId} isCloned={overview.is_cloned} searchPattern={overview.search_pattern} />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <div className="flex h-[calc(100vh-52px)]">
        <DocumentList
          repoId={repoId}
          overview={overview}
          hasLoadError={hasLoadError}
          onRetry={handleRetry}
          selectedPath={selectedDocument?.path ?? null}
          onSelectDocument={selectDocument}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          {isLoading && <DocumentSkeleton />}
          {selectedDocument && (
            // A new document starts at its top.
            <DocumentPreview
              key={selectedDocument.path}
              repoId={repoId}
              document={selectedDocument}
              view={documentView}
              onViewChange={setDocumentView}
            />
          )}
        </div>
      </div>
    </AppShell>
  );
}
