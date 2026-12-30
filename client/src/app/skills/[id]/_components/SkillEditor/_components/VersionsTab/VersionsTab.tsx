/* VersionsTab — every saved body of a skill, newest first. Diff compares a
   version with the current one; Restore saves its body as a new version, so
   nothing is lost and no confirmation is needed. */
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Badge, ErrorState, Skeleton } from "@devdigest/ui";
import type { Skill } from "@devdigest/shared";
import { useRestoreSkillVersion } from "@/domains/skills/mutations";
import { useSkillVersions } from "@/domains/skills/queries";
import { useToast } from "@/lib/toast";
import { VersionDiffModal } from "./_components/VersionDiffModal";
import { VersionRow } from "./_components/VersionRow";
import { useInvalidateSkillUsers } from "@/app/skills/_components/useInvalidateSkillUsers";

interface IVersionsTabProps {
  skill: Skill;
}

export function VersionsTab({ skill }: IVersionsTabProps) {
  const t = useTranslations("skills");
  const toast = useToast();
  const invalidateSkillUsers = useInvalidateSkillUsers();
  const { data: versions, isLoading, isError, refetch } = useSkillVersions(skill.id);
  const restoreVersion = useRestoreSkillVersion({ onChanged: invalidateSkillUsers });
  const [diffVersion, setDiffVersion] = useState<number | null>(null);

  const currentVersion = versions?.find((version) => {
    return version.is_current;
  });

  const handleRetry = () => {
    void refetch();
  };

  const handleCloseDiff = () => {
    setDiffVersion(null);
  };

  const handleRestore = (version: number) => {
    restoreVersion.mutate(
      { id: skill.id, version },
      {
        onSuccess: (restoredSkill) => {
          setDiffVersion(null);
          toast.success(t("versions.restoredToast", { from: version, to: restoredSkill.version }));
        },
      },
    );
  };

  return (
    <div className="max-w-[720px]">
      <div className="mb-1 flex items-center gap-2.5">
        <h2 className="text-base font-bold">{t("versions.title")}</h2>
        {versions && <Badge>{t("versions.count", { count: versions.length })}</Badge>}
      </div>
      <p className="mb-4 text-[13px] text-text-muted">{t("versions.subtitle")}</p>

      {isLoading && (
        <div className="flex flex-col gap-2">
          <Skeleton height={62} />
          <Skeleton height={62} />
        </div>
      )}
      {isError && !versions && <ErrorState body={t("versions.loadError")} onRetry={handleRetry} />}
      {versions && (
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {versions.map((version) => {
            return (
              <VersionRow
                key={version.version}
                version={version}
                isRestoring={restoreVersion.isPending}
                onDiff={setDiffVersion}
                onRestore={handleRestore}
              />
            );
          })}
        </ol>
      )}

      {diffVersion !== null && (
        <VersionDiffModal
          skill={skill}
          currentVersion={currentVersion?.version ?? skill.version}
          version={diffVersion}
          isRestoring={restoreVersion.isPending}
          onRestore={handleRestore}
          onClose={handleCloseDiff}
        />
      )}
    </div>
  );
}
