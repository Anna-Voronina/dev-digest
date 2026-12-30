/* DocumentPreview — the right column of the Project Context page: the selected
   document's header with its actions, a bar with the view switch and the document's data,
   and its text. */
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ProjectDocument } from "@devdigest/shared";
import { Button, Icon } from "@devdigest/ui";
import { DocumentPathTitle } from "@/app/_components/DocumentPathTitle";
import { DocumentText } from "@/app/_components/DocumentText";
import { DocumentTypeBadge } from "@/app/_components/DocumentTypeBadge";
import { DocumentViewSwitch } from "@/app/_components/DocumentViewSwitch";
import type { DocumentViewType } from "@/domains/project-context/constants";
import { formatTokenCount } from "@/lib/format-cost";
import { githubEditUrl } from "@/lib/github-urls";
import { useActiveRepo } from "@/lib/repo-context";
import { AttachDialog } from "../AttachDialog";

interface IDocumentPreviewProps {
  repoId: string;
  document: ProjectDocument;
  view: DocumentViewType;
  onViewChange: (nextView: DocumentViewType) => void;
}

export function DocumentPreview({ repoId, document, view, onViewChange }: IDocumentPreviewProps) {
  const t = useTranslations("context");
  const { activeRepo } = useActiveRepo();
  const [isAttaching, setIsAttaching] = useState(false);

  // Unknown until the repositories are loaded.
  const editUrl = activeRepo ? githubEditUrl(activeRepo.full_name, activeRepo.default_branch, document.path) : null;

  const handleAttach = (event: React.MouseEvent<HTMLButtonElement>) => {
    // Not every browser focuses a clicked button, and the dialog returns the focus there.
    event.currentTarget.focus();
    setIsAttaching(true);
  };

  return (
    <>
      {/* Without room for both, the actions move below, so the path gets the whole width. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-6 py-3">
        <div className="flex min-w-0 items-start gap-3">
          <h2 className="min-w-0 text-[13px] font-semibold">
            <DocumentPathTitle path={document.path} type={document.type} />
          </h2>
          {/* A flex box is only as high as the badge. */}
          <div className="flex shrink-0">
            <DocumentTypeBadge type={document.type} />
          </div>
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
          {editUrl && (
            <a
              href={editUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-accent-text! hover:underline!"
            >
              {t("document.editOnGitHub")}
              <Icon.ExternalLink size={13} />
            </a>
          )}
          <Button kind="primary" size="sm" icon="Plus" onClick={handleAttach}>
            {t("page.attachTo")}
          </Button>
        </div>
      </div>

      {/* Outside the scrolling area, so it stays in place. As high without the switch as with it. */}
      <div className="flex min-h-[50px] shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-bg-surface px-6 py-2">
        {/* A file that is too large or empty has no text to switch. */}
        {document.problem === null && <DocumentViewSwitch view={view} onChange={onViewChange} />}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2 text-xs text-text-muted">
          <span className="tnum">{t("document.tokens", { tokens: formatTokenCount(document.tokens) })}</span>
          <span aria-hidden>·</span>
          <span className="flex items-center gap-1.5">
            <Icon.Cpu size={13} />
            {t("document.usedBy", { count: document.agent_count })}
          </span>
        </div>
      </div>

      <div className="relative min-h-0 flex-1 overflow-auto p-6">
        <div className="max-w-[680px]">
          <DocumentText repoId={repoId} document={document} view={view} />
        </div>
      </div>

      {isAttaching && <AttachDialog repoId={repoId} document={document} onClose={() => setIsAttaching(false)} />}
    </>
  );
}
