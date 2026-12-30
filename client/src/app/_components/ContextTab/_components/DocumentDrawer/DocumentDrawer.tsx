/* DocumentDrawer — the preview of one document from a Context tab, with the same
   attach and detach as its checkbox. */
"use client";

import { useTranslations } from "next-intl";
import type { ProjectDocument } from "@devdigest/shared";
import { Button, Drawer, Icon } from "@devdigest/ui";
import { DocumentPathTitle } from "@/app/_components/DocumentPathTitle";
import { DocumentText } from "@/app/_components/DocumentText";
import { DocumentTypeBadge } from "@/app/_components/DocumentTypeBadge";
import { DocumentViewSwitch } from "@/app/_components/DocumentViewSwitch";
import type { DocumentViewType } from "@/domains/project-context/constants";
import { checkIsAttachLocked } from "@/domains/project-context/utils";
import { formatTokenCount } from "@/lib/format-cost";
import { githubEditUrl } from "@/lib/github-urls";
import type { Repo } from "@/lib/types";

interface IDocumentDrawerProps {
  repo: Repo;
  document: ProjectDocument;
  isAttached: boolean;
  /** Saved for the agent or skill, so it can be attached again until the save. */
  isSaved: boolean;
  view: DocumentViewType;
  onViewChange: (nextView: DocumentViewType) => void;
  onToggle: (path: string, isAttached: boolean) => void;
  onClose: () => void;
}

export function DocumentDrawer({
  repo,
  document,
  isAttached,
  isSaved,
  view,
  onViewChange,
  onToggle,
  onClose,
}: IDocumentDrawerProps) {
  const t = useTranslations("context");

  const handleToggle = () => {
    onToggle(document.path, !isAttached);
  };

  return (
    <Drawer
      width={560}
      title={
        <DocumentPathTitle path={document.path} type={document.type} />
      }
      subtitle={
        <span className="mt-1 flex flex-wrap items-center gap-3">
          <DocumentTypeBadge type={document.type} />
          <span className="inline-flex items-center gap-1.5">
            <Icon.Cpu size={13} />
            {t("document.usedBy", { count: document.agent_count })}
          </span>
          <span className="mono">{t("document.tokens", { tokens: formatTokenCount(document.tokens) })}</span>
        </span>
      }
      onClose={onClose}
    >
      <div className="flex flex-col items-start gap-3.5">
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Button
            kind={isAttached ? "secondary" : "primary"}
            size="sm"
            icon={isAttached ? "Check" : "Plus"}
            onClick={handleToggle}
            disabled={checkIsAttachLocked(document.problem, isAttached || isSaved)}
          >
            {isAttached ? t("tab.isAttached") : t("tab.attach")}
          </Button>
          {document.problem === null && <DocumentViewSwitch view={view} onChange={onViewChange} />}
        </div>
        <div className="w-full min-w-0 rounded-[7px] border border-border p-4">
          <DocumentText repoId={repo.id} document={document} view={view} />
        </div>
        {document.problem === "too_large" && (
          <a
            href={githubEditUrl(repo.full_name, repo.default_branch, document.path)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[13px] text-accent-text! hover:underline!"
          >
            <Icon.ExternalLink size={13} />
            {t("document.editOnGitHub")}
          </a>
        )}
      </div>
    </Drawer>
  );
}
