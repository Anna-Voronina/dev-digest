/* ContextTab — the "Context" tab of the agent and skill editors: the documents of the
   active repository that are attached to one agent or skill. It mounts on its first
   visit and then stays, hidden, so unsaved changes survive another tab. */
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { EmptyState, ErrorState } from "@devdigest/ui";
import { useRepos } from "@/lib/hooks/core";
import type { DocumentsOwnerType } from "@/domains/project-context/types";
import { useActiveRepo } from "@/lib/repo-context";
import { DocumentRowsSkeleton } from "./_components/DocumentRowsSkeleton";
import { DocumentsEditor } from "./_components/DocumentsEditor";

interface IContextTabProps {
  isActive: boolean;
  owner: DocumentsOwnerType;
}

export function ContextTab({ isActive, owner }: IContextTabProps) {
  const [hasBeenActive, setHasBeenActive] = useState(isActive);

  if (isActive && !hasBeenActive) {
    setHasBeenActive(true);
  }

  if (!hasBeenActive) {
    return null;
  }

  return (
    // The classes only when shown: a `flex` class would win over `hidden`.
    <div hidden={!isActive} className={isActive ? "flex h-full min-h-0 flex-1 flex-col" : undefined}>
      <RepositoryDocuments owner={owner} isActive={isActive} />
    </div>
  );
}

/** Picks the repository. Separate, so nothing is requested before the first visit. */
function RepositoryDocuments({ owner, isActive }: IContextTabProps) {
  const t = useTranslations("context");
  const router = useRouter();
  const { activeRepo, reposLoaded } = useActiveRepo();
  const { isError: hasReposError, refetch: refetchRepos } = useRepos();

  if (activeRepo) {
    return <DocumentsEditor key={activeRepo.id} repo={activeRepo} owner={owner} isActive={isActive} />;
  }

  const handleAddRepository = () => {
    router.push("/onboarding");
  };

  const handleRetry = () => {
    void refetchRepos();
  };

  return (
    <div className="max-w-[720px]">
      <h2 className="text-base font-bold">{t("tab.title")}</h2>
      {reposLoaded && (
        <EmptyState
          icon="Folder"
          title={t("list.noRepo.title")}
          body={t("list.noRepo.body")}
          cta={t("list.noRepo.cta")}
          onCta={handleAddRepository}
        />
      )}
      {!reposLoaded && hasReposError && <ErrorState title={t("list.loadError")} onRetry={handleRetry} />}
      {!reposLoaded && !hasReposError && <DocumentRowsSkeleton className="mt-3 min-h-0 overflow-hidden" />}
    </div>
  );
}
