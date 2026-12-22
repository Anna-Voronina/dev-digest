import type { ConventionCandidate, ConventionsOverview, ConventionStatus } from "@devdigest/shared";
import {
  CONVENTION_SKILL_INTRO,
  EVIDENCE_PREVIEW_LINES,
  CONVENTION_SKILL_NAME,
  EVIDENCE_FILES_MAX,
  FALLBACK_CATEGORY,
} from "./constants";

const MIN_FENCE_LENGTH = 3;

export function filterConventionsByStatus(
  conventions: ConventionCandidate[],
  status: ConventionStatus,
): ConventionCandidate[] {
  return conventions.filter((convention) => {
    return convention.status === status;
  });
}

export function filterAcceptedConventions(conventions: ConventionCandidate[]): ConventionCandidate[] {
  return filterConventionsByStatus(conventions, "accepted");
}

/** How many conventions each tab holds. */
export function countConventionsByStatus(conventions: ConventionCandidate[]): Record<ConventionStatus, number> {
  const counts: Record<ConventionStatus, number> = { pending: 0, accepted: 0, rejected: 0 };

  conventions.forEach((convention) => {
    counts[convention.status] += 1;
  });

  return counts;
}

/** Clicking the decision that is already active takes it back. */
export function getNextStatus(
  currentStatus: ConventionStatus,
  clickedStatus: ConventionStatus,
): ConventionStatus {
  return currentStatus === clickedStatus ? "pending" : clickedStatus;
}

/** One line of text without outer spaces: a rule is a single sentence, also in the skill body. */
export function normalizeRule(rule: string): string {
  return rule.trim().replace(/\s+/g, " ");
}

/** `src/a.ts:23-31`, or `src/a.ts:25` for a single line. */
export function formatEvidenceLocation(convention: ConventionCandidate): string {
  const { evidence_path: path, evidence_start_line: startLine, evidence_end_line: endLine } = convention;

  if (startLine === endLine) {
    return `${path}:${startLine}`;
  }

  return `${path}:${startLine}-${endLine}`;
}

export interface ISnippetPreview {
  /** The lines to show while collapsed: all of them when the snippet is short. */
  previewText: string;
  totalLines: number;
  isTruncated: boolean;
}

/** The first lines of a snippet for the collapsed card, and whether anything is hidden. */
export function getSnippetPreview(snippet: string, maxLines = EVIDENCE_PREVIEW_LINES): ISnippetPreview {
  const lines = snippet.split("\n");
  const isTruncated = lines.length > maxLines;

  return {
    previewText: isTruncated ? lines.slice(0, maxLines).join("\n") : snippet,
    totalLines: lines.length,
    isTruncated,
  };
}

/** The overview with one convention swapped in place, so the cards keep their order. */
export function replaceConvention(
  overview: ConventionsOverview,
  updatedConvention: ConventionCandidate,
): ConventionsOverview {
  return {
    ...overview,
    candidates: overview.candidates.map((candidate) => {
      return candidate.id === updatedConvention.id ? updatedConvention : candidate;
    }),
  };
}

/** The files the conventions were found in, each once, up to what the API accepts. */
export function getEvidenceFiles(conventions: ConventionCandidate[]): string[] {
  const paths = conventions.map((convention) => {
    return convention.evidence_path;
  });

  return [...new Set(paths)].slice(0, EVIDENCE_FILES_MAX);
}

/**
 * The starting body of a skill made from conventions: a title, an instruction,
 * then a section per category with each rule and its evidence. Only accepted
 * conventions are included, whatever the caller passes.
 */
export function buildConventionSkillBody(conventions: ConventionCandidate[]): string {
  const conventionsByCategory = groupByCategory(filterAcceptedConventions(conventions));
  const sections = [...conventionsByCategory].map(([category, categoryConventions]) => {
    return [`## ${category}`, ...categoryConventions.map(formatConvention)].join("\n\n");
  });

  return [`# ${CONVENTION_SKILL_NAME}`, CONVENTION_SKILL_INTRO, ...sections].join("\n\n");
}

function groupByCategory(conventions: ConventionCandidate[]): Map<string, ConventionCandidate[]> {
  const conventionsByCategory = new Map<string, ConventionCandidate[]>();

  conventions.forEach((convention) => {
    const category = convention.category.trim().replace(/\s+/g, " ").toLowerCase() || FALLBACK_CATEGORY;
    const categoryConventions = conventionsByCategory.get(category) ?? [];

    conventionsByCategory.set(category, [...categoryConventions, convention]);
  });

  return conventionsByCategory;
}

function formatConvention(convention: ConventionCandidate): string {
  const fence = buildCodeFence(convention.evidence_snippet);

  return [
    normalizeRule(convention.rule),
    `Detected in \`${formatEvidenceLocation(convention)}\`:`,
    `${fence}\n${convention.evidence_snippet}\n${fence}`,
  ].join("\n\n");
}

/** A fence longer than any run of backticks in the code, so the code can't close it early. */
function buildCodeFence(code: string): string {
  const backtickRuns = code.match(/`+/g) ?? [];
  const longestRun = backtickRuns.reduce((longest, run) => {
    return Math.max(longest, run.length);
  }, 0);

  return "`".repeat(Math.max(MIN_FENCE_LENGTH, longestRun + 1));
}
