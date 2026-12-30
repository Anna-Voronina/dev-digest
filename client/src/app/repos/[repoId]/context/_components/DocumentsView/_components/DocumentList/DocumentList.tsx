/* DocumentList — the left column of the Project Context page: what is searched
   and at which commit, the search field, the documents and their total. The
   header stays while the list loads or fails. */
"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import type { ProjectDocuments } from "@devdigest/shared";
import { ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { BreakablePath } from "@/app/_components/BreakablePath";
import { DocumentProblemBadge } from "@/app/_components/DocumentProblemBadge";
import { DocumentTypeBadge } from "@/app/_components/DocumentTypeBadge";
import { NoMatches } from "@/app/_components/NoMatches";
import { ResyncButton } from "@/app/_components/ResyncButton";
import { ResyncError } from "@/app/_components/ResyncError";
import { filterDocuments } from "@/domains/project-context/utils";
import { formatTokenCount } from "@/lib/format-cost";
import { useIsResyncingRepoIntel } from "@/lib/hooks/repo-intel";
import { CommitLabel } from "../CommitLabel";
import { CopyStateDot } from "./_components/CopyStateDot";
import { SearchPatternsInfo } from "./_components/SearchPatternsInfo";

/** Enough loading cards to fill the list in a tall window; the rest is cut off. */
const SKELETON_CARD_COUNT = 20;

/** With its 12px gap, as high as a card with a one-line path and the 2px gap between cards. */
const SKELETON_CARD_HEIGHT = 44;

interface IDocumentListProps {
  repoId: string;
  /** Missing while the list loads, or when it couldn't be loaded. */
  overview: ProjectDocuments | undefined;
  hasLoadError: boolean;
  onRetry: () => void;
  selectedPath: string | null;
  onSelectDocument: (path: string) => void;
}

export function DocumentList({
  repoId,
  overview,
  hasLoadError,
  onRetry,
  selectedPath,
  onSelectDocument,
}: IDocumentListProps) {
  const t = useTranslations("context");
  const [searchText, setSearchText] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const isResyncing = useIsResyncingRepoIntel(repoId);

  const documents = overview?.documents ?? [];
  const isLoading = !overview && !hasLoadError;
  const listedDocuments = filterDocuments(documents, searchText);
  const hasNoMatches = documents.length > 0 && listedDocuments.length === 0;
  // The footer counts every document found, also one that is too large to attach.
  const totalTokens = documents.reduce((total, document) => total + document.tokens, 0);

  const handleClearSearch = () => {
    setSearchText("");
    searchRef.current?.focus();
  };

  const handleSearchChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSearchText(event.target.value);
  };

  return (
    <div className="flex w-[320px] shrink-0 flex-col border-r border-border bg-bg-surface">
      <div className="flex flex-col gap-2 px-3.5 pb-2.5 pt-3.5">
        <div className="relative flex h-5 items-center gap-1.5">
          <h1 className="whitespace-nowrap text-[11px] font-bold uppercase tracking-wider text-text-muted">
            {t("page.title")}
          </h1>
          {overview && <SearchPatternsInfo searchPattern={overview.search_pattern} />}
        </div>
        {/* One height in every state, so the list below doesn't move. */}
        <div className="flex h-7 items-center justify-between gap-2">
          <div className="min-w-0">
            {/* Always there, so a screen reader announces the text that appears in it. */}
            <div role="status">
              {isResyncing && (
                <p className="flex items-center gap-1.5 text-xs text-text-muted">
                  <Icon.GitCommit size={13} className="shrink-0" />
                  {t("resync.running")}
                </p>
              )}
            </div>
            {!isResyncing && (overview ? <CommitLabel commit={overview.commit} /> : <Skeleton width={150} />)}
          </div>
          <ResyncButton repoId={repoId} isIconOnly />
        </div>
        <ResyncError repoId={repoId} />
        <div className="flex items-center gap-2 rounded-[7px] border border-border bg-bg-primary px-2.5 py-1.5 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent">
          <Icon.Search size={13} className="text-text-muted" />
          <input
            ref={searchRef}
            value={searchText}
            onChange={handleSearchChange}
            placeholder={t("page.searchPlaceholder")}
            aria-label={t("page.searchPlaceholder")}
            className="min-w-0 flex-1 border-none bg-transparent text-xs leading-normal text-text-primary outline-none"
          />
        </div>
      </div>

      <div className={`relative min-h-0 flex-1 px-2.5 pb-2.5 ${isLoading ? "overflow-hidden [scrollbar-gutter:stable]" : "overflow-auto"}`}>
        {isLoading && (
          <div role="status" className="relative">
            <span className="sr-only">{t("list.loading")}</span>
            <div aria-hidden="true" className="flex flex-col gap-3">
              {Array.from({ length: SKELETON_CARD_COUNT }, (_, index) => (
                <Skeleton key={index} height={SKELETON_CARD_HEIGHT} style={{ borderRadius: 7 }} />
              ))}
            </div>
          </div>
        )}
        {hasLoadError && <ErrorState title={t("list.loadError")} onRetry={onRetry} />}
        <NoMatches
          isShown={hasNoMatches}
          announcement={t("list.noMatches")}
          title={t("list.noMatchesTitle", { text: searchText.trim() })}
          description={t("list.noSearchMatches")}
          clearLabel={t("list.clearSearch")}
          onClear={handleClearSearch}
          className="h-full"
        />
        <ul className="flex flex-col gap-0.5">
          {listedDocuments.map((document) => {
            const isSelected = document.path === selectedPath;

            return (
              <li key={document.path}>
                <button
                  type="button"
                  onClick={() => onSelectDocument(document.path)}
                  aria-current={isSelected ? "true" : undefined}
                  className={`flex w-full items-start gap-2 rounded-[7px] border-none px-2 py-2 text-left text-text-primary hover:bg-bg-hover ${isSelected ? "bg-bg-hover" : "bg-transparent"}`}
                >
                  <Icon.FileText size={14} className={`mt-0.5 shrink-0 ${isSelected ? "text-accent" : "text-text-muted"}`} />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="mono text-xs">
                      <BreakablePath path={document.path} />
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <DocumentTypeBadge type={document.type} />
                      <span className="tnum text-[11px] text-text-muted">
                        {t("document.tokens", { tokens: formatTokenCount(document.tokens) })}
                      </span>
                      {document.problem && <DocumentProblemBadge problem={document.problem} />}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {overview && (
        <div className="flex items-start gap-2 border-t border-border px-3.5 py-2.5 text-[11.5px] text-text-muted">
          <CopyStateDot repoId={repoId} />
          <p className="tnum">
            {t("page.indexed", { count: documents.length, tokens: totalTokens.toLocaleString("en-US") })}
          </p>
        </div>
      )}
    </div>
  );
}
