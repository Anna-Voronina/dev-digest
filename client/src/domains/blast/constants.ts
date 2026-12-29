import type { BlastDegradedReason, ResyncFailureReason } from "@devdigest/shared";
import type { BlastColumnKind, IRebuildAlertKeys } from "./types";

/**
 * With this many shown callers or fewer, every symbol starts open. It isn't the
 * server's limit of callers per symbol.
 */
export const EXPAND_ALL_MAX_CALLERS = 20;

/** Message keys in the `blast` namespace that say why the map may be incomplete. */
export const BLAST_REASON_KEYS: Record<BlastDegradedReason, string> = {
  flag_off: "reason.flag_off",
  index_failed: "reason.index_failed",
  index_partial: "reason.index_partial",
  repo_too_large: "reason.repo_too_large",
  no_data: "reason.no_data",
};

/** Message keys in the `blast` namespace that say why a rebuild failed. */
export const REBUILD_FAILURE_KEYS: Record<ResyncFailureReason, IRebuildAlertKeys> = {
  download_failed: {
    title: "rebuild.reason.download_failed.title",
    text: "rebuild.reason.download_failed.text",
  },
  not_cloned: {
    title: "rebuild.reason.not_cloned.title",
    text: "rebuild.reason.not_cloned.text",
  },
  index_build_failed: { title: "rebuild.reason.index_build_failed.title" },
};

/**
 * The graph's sizes in pixels. Boxes have fixed sizes, so that every position can be
 * calculated. The four columns and three gaps fit a 1440px window.
 */
export const BLAST_GRAPH_SIZES = {
  columnWidths: { symbols: 220, callers: 320, endpoints: 280, crons: 200 },
  columnGap: 96,
  rowGap: 16,
  /** A symbol, an endpoint or a cron job. */
  boxHeight: 40,
  fileHeaderHeight: 30,
  callerHeight: 26,
  fileBottomPadding: 6,
} as const;

/** Classes of every box in the graph. The scroll margin keeps a focused box clear of the sticky headings. */
export const BLAST_BOX_CLASS =
  "absolute scroll-mt-20 rounded-lg border bg-bg-elevated transition-opacity duration-150";

/** A box, or a caller line, outside the highlighted path. */
export const BLAST_FADED_CLASS = "opacity-20";

/** The color of each kind, the same in the card and the graph. */
export const BLAST_KIND_TEXT_CLASSES: Record<BlastColumnKind, string> = {
  symbols: "text-accent",
  callers: "text-violet",
  endpoints: "text-ok",
  crons: "text-warn",
};

/**
 * The header of a block of the card that opens and closes: only its border while closed,
 * dark while open or hovered. Not `bg-hover`: the count's badge has that color and would disappear.
 */
export const BLAST_HEADER_CLASSES = {
  open: "flex w-full items-center gap-2 rounded-t-md bg-bg-surface px-3 py-2 text-left",
  closed: "flex w-full items-center gap-2 rounded-md px-3 py-2 text-left hover:bg-bg-surface",
} as const;
