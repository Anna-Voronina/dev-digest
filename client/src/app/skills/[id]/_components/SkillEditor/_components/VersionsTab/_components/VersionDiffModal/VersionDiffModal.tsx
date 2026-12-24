/* VersionDiffModal — what restoring a version would change: a diff from the
   current body to that version's body, with Restore in the footer. */
"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { Button, ErrorState, Modal, Skeleton } from "@devdigest/ui";
import type { Skill } from "@devdigest/shared";
import { DiffViewer } from "@/components/diff-viewer";
import { useSkillVersion } from "@/domains/skills/queries";
import { buildSkillBodyDiff } from "@/domains/skills/utils";

interface IVersionDiffModalProps {
  skill: Skill;
  /** The "before" side. From the version list, which can be newer than the loaded skill. */
  currentVersion: number;
  version: number;
  isRestoring: boolean;
  onRestore: (version: number) => void;
  onClose: () => void;
}

export function VersionDiffModal({
  skill,
  currentVersion,
  version,
  isRestoring,
  onRestore,
  onClose,
}: IVersionDiffModalProps) {
  const t = useTranslations("skills");
  const selectedQuery = useSkillVersion(skill.id, version);
  const currentQuery = useSkillVersion(skill.id, currentVersion);

  const selectedBody = selectedQuery.data?.body;
  const currentBody = currentQuery.data?.body;
  const isReady = selectedBody !== undefined && currentBody !== undefined;
  const hasError = !isReady && (selectedQuery.isError || currentQuery.isError);
  const isLoading = !isReady && !hasError;
  const canRestore = isReady && selectedBody !== currentBody && !isRestoring;

  // Comparing long bodies is slow, and the dialog renders again while restoring.
  const bodyDiff = useMemo(() => {
    if (currentBody === undefined || selectedBody === undefined) {
      return null;
    }

    return buildSkillBodyDiff(currentBody, selectedBody);
  }, [currentBody, selectedBody]);

  const getNoDiffMessage = (): string => {
    if (!bodyDiff) {
      return t("versions.tooDifferent");
    }

    return selectedBody === currentBody ? t("versions.noDifference") : t("versions.endLineBreakDifference");
  };

  const handleRetry = () => {
    if (selectedQuery.isError) {
      void selectedQuery.refetch();
    }

    if (currentQuery.isError) {
      void currentQuery.refetch();
    }
  };

  const handleRestore = () => {
    onRestore(version);
  };

  return (
    <Modal
      width={860}
      title={t("versions.diffTitle", { version, current: currentVersion })}
      subtitle={t("versions.diffSubtitle", { version })}
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2.5">
          <Button kind="ghost" onClick={onClose}>
            {t("versions.close")}
          </Button>
          <Button kind="primary" icon="History" onClick={handleRestore} disabled={!canRestore}>
            {isRestoring ? t("versions.restoring") : t("versions.restoreLabel", { version })}
          </Button>
        </div>
      }
    >
      <div className="p-6">
        {isLoading && <Skeleton height={200} />}
        {hasError && <ErrorState body={t("versions.versionLoadError")} onRetry={handleRetry} />}
        {isReady && !bodyDiff?.patch && <p className="text-[13px] text-text-muted">{getNoDiffMessage()}</p>}
        {isReady && bodyDiff?.patch && (
          <DiffViewer files={[{ path: `${skill.name}.md`, ...bodyDiff }]} isExpandedByDefault />
        )}
      </div>
    </Modal>
  );
}
