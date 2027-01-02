import type { BriefGap, BriefInput, PrBriefRecord, PrDetail } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";
import { GAP_ENTRY_KEYS, GAP_NAME_KEYS, GAP_REASON_KEYS } from "./constants";
import type { IGapEntry, IGapMessage } from "./types";

/** What a brief is based on: it changes with the PR's title, description or newest commit. */
export function buildPrVersion({ title, body, head_sha: headSha }: Pick<PrDetail, "title" | "body" | "head_sha">): string {
  return JSON.stringify([title, body ?? "", headSha]);
}

export function getGapEntry({ input, reason, label, included, total }: BriefGap): IGapEntry {
  // Without a path, the attached documents couldn't be read at all.
  const isUnreadable = input === "document" && label === null;

  return {
    nameKey: GAP_ENTRY_KEYS[input],
    reasonKey: isUnreadable ? "gaps.document.unreadable" : (GAP_REASON_KEYS[input][reason] ?? "gaps.other"),
    values: { label: label ?? "", included: included ?? 0, total: total ?? 0 },
  };
}

/**
 * The inputs that have a gap, each one once. Documents have their number, which is 0 when
 * they couldn't be read at all.
 */
export function listGapNames(gaps: BriefGap[]): IGapMessage[] {
  const inputs = Object.keys(GAP_NAME_KEYS) as BriefInput[];
  const documentCount = gaps.filter(({ input, label }) => input === "document" && label !== null).length;

  return inputs
    .filter((input) => gaps.some((gap) => gap.input === input))
    .map((input) => {
      return { key: GAP_NAME_KEYS[input], values: { count: documentCount } };
    });
}

export function getFocusItemKey(index: number): string {
  return `focus:${index}`;
}

export function getRiskFileKey(riskIndex: number, path: string): string {
  return `risk:${riskIndex}:${path}`;
}

/**
 * Where a file that isn't in the PR's diff can be read on GitHub: a file of the Blast Radius
 * map at the indexed commit, any other at the brief's commit. Null without that commit or
 * the repository.
 */
export function getBriefFileUrl(
  brief: Pick<PrBriefRecord, "map_files" | "indexed_sha" | "head_sha">,
  repoFullName: string | null,
  path: string,
  line: number | null,
): string | null {
  const sha = brief.map_files.includes(path) ? brief.indexed_sha : brief.head_sha;

  if (!repoFullName || !sha) {
    return null;
  }

  return githubBlobUrl(repoFullName, sha, path, line ?? undefined);
}
