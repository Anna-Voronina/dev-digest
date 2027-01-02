import type { FindingRecord, PrFile, ReviewRecord, SmartDiffGroup } from "@devdigest/shared";
import { sortBySeverity } from "@/lib/severity";
import type { IFileGroup } from "./types";

/**
 * The PR's files under the roles of the response's groups. Groups keep the
 * response's order and files keep the PR's. A file without a role goes to core,
 * so it is never hidden.
 */
export function groupFilesByRole(files: PrFile[], groups: SmartDiffGroup[]): IFileGroup[] {
  const rolesByPath = new Map(
    groups.flatMap((group) => {
      return group.files.map((file) => {
        return [file.path, group.role] as const;
      });
    }),
  );

  return groups.map(({ role }) => {
    return {
      role,
      files: files.filter((file) => {
        return (rolesByPath.get(file.path) ?? "core") === role;
      }),
    };
  });
}

/**
 * The findings the diff shows: those of each agent's newest review, the most
 * severe first, dismissed ones included. A finding in a file that is no longer
 * in the PR has no place there.
 */
export function getDiffFindings(reviews: ReviewRecord[], files: PrFile[]): FindingRecord[] {
  const filePaths = new Set(
    files.map((file) => {
      return file.path;
    }),
  );
  const findings = reviews.flatMap((review) => {
    return review.is_latest_round ? review.findings : [];
  });

  return sortBySeverity(
    findings.filter((finding) => {
      return filePaths.has(finding.file);
    }),
  );
}

/** Whether a finding still counts: accepted ones do, dismissed ones don't. */
export function isActiveFinding(finding: FindingRecord): boolean {
  return !finding.dismissed_at;
}

export function getPathsWithActiveFindings(findings: FindingRecord[]): Set<string> {
  return new Set(
    findings.filter(isActiveFinding).map((finding) => {
      return finding.file;
    }),
  );
}

/** The newest review of any agent, or null. The API returns the newest first. */
export function findNewestReview(reviews: ReviewRecord[]): ReviewRecord | null {
  const newestReview = reviews.find((review) => {
    return review.kind === "review";
  });

  return newestReview ?? null;
}

/** Critical findings that weren't dismissed. */
export function countBlockers(findings: FindingRecord[]): number {
  return findings.filter((finding) => {
    return finding.severity === "CRITICAL" && isActiveFinding(finding);
  }).length;
}

export function hasCompletedReview(reviews: ReviewRecord[]): boolean {
  return reviews.some((review) => {
    return review.is_latest_round;
  });
}
