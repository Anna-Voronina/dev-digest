import type { BriefGapReason, BriefInput } from "@devdigest/shared";

/** How often the state is reloaded while the server generates a brief. */
export const BRIEF_POLL_MS = 4_000;

/** Message keys (`brief` namespace) of the inputs' names, in the order they are named. */
export const GAP_NAME_KEYS: Record<BriefInput, string> = {
  intent: "gaps.name.intent",
  blast: "gaps.name.blast",
  description: "gaps.name.description",
  issue: "gaps.name.issue",
  files: "gaps.name.files",
  line_ranges: "gaps.name.lineRanges",
  callers: "gaps.name.callers",
  document: "gaps.name.documents",
};

/** Message keys (`brief` namespace) of the inputs' names on their own line of the open row. */
export const GAP_ENTRY_KEYS: Record<BriefInput, string> = {
  intent: "gaps.entry.intent",
  blast: "gaps.entry.blast",
  description: "gaps.entry.description",
  issue: "gaps.entry.issue",
  files: "gaps.entry.files",
  line_ranges: "gaps.entry.lineRanges",
  callers: "gaps.entry.callers",
  document: "gaps.entry.documents",
};

/** Message keys (`brief` namespace) of the reasons of the gaps the server sends. */
export const GAP_REASON_KEYS: Record<BriefInput, Partial<Record<BriefGapReason, string>>> = {
  intent: { missing: "gaps.intent.missing", outdated: "gaps.intent.outdated" },
  blast: { missing: "gaps.blast.missing", incomplete: "gaps.blast.incomplete" },
  description: {
    missing: "gaps.description.missing",
    shortened: "gaps.description.shortened",
    left_out: "gaps.description.leftOut",
  },
  issue: {
    missing: "gaps.issue.missing",
    shortened: "gaps.issue.shortened",
    left_out: "gaps.issue.leftOut",
  },
  files: { missing: "gaps.files.missing", shortened: "gaps.files.shortened" },
  line_ranges: {
    incomplete: "gaps.lineRanges.incomplete",
    shortened: "gaps.lineRanges.shortened",
    left_out: "gaps.lineRanges.leftOut",
  },
  callers: { shortened: "gaps.callers.shortened", left_out: "gaps.callers.leftOut" },
  document: {
    missing: "gaps.document.missing",
    too_large: "gaps.document.tooLarge",
    empty: "gaps.document.empty",
    shortened: "gaps.document.shortened",
    left_out: "gaps.document.leftOut",
  },
};
