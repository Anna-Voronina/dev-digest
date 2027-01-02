import { z } from 'zod';

/**
 * Contracts of a PR's Overview and Files changed: Intent, Blast radius, Risks,
 * PR History, Smart Diff and PR Brief.
 */

// ---- Intent ----
export const Intent = z.object({
  summary: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
});
export type Intent = z.infer<typeof Intent>;

/** How much the intent can be trusted; it is limited by what was read. */
export const IntentConfidence = z.enum(['high', 'medium', 'low']);
export type IntentConfidence = z.infer<typeof IntentConfidence>;

export const IntentSourceKind = z.enum([
  'title',
  'description',
  'files',
  'issue',
  'document',
  'ticket',
  'link',
]);
export type IntentSourceKind = z.infer<typeof IntentSourceKind>;

export const IntentSourceStatus = z.enum(['used', 'shortened', 'missing']);
export type IntentSourceStatus = z.infer<typeof IntentSourceStatus>;

export const IntentMissingReason = z.enum([
  'empty',
  'unavailable',
  'not_connected',
  'other_repo',
  'unsupported',
  'limit',
]);
export type IntentMissingReason = z.infer<typeof IntentMissingReason>;

/** One thing the intent was (or couldn't be) based on. */
export const IntentSource = z.object({
  kind: IntentSourceKind,
  /** "#471", "docs/plan.md", "ENG-12"; for title, description and files: the kind itself. */
  label: z.string(),
  status: IntentSourceStatus,
  /** Set only when status is 'missing'. */
  reason: IntentMissingReason.nullable(),
});
export type IntentSource = z.infer<typeof IntentSource>;

// ---- Blast radius ----
export const ChangedSymbol = z.object({
  name: z.string(),
  file: z.string(),
  kind: z.string(),
});
export type ChangedSymbol = z.infer<typeof ChangedSymbol>;

export const BlastCaller = z.object({
  name: z.string(),
  file: z.string(),
  line: z.number().int(),
});
export type BlastCaller = z.infer<typeof BlastCaller>;

export const DownstreamImpact = z.object({
  symbol: z.string(),
  callers: z.array(BlastCaller),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
});
export type DownstreamImpact = z.infer<typeof DownstreamImpact>;

export const BlastRadius = z.object({
  changed_symbols: z.array(ChangedSymbol),
  downstream: z.array(DownstreamImpact),
  summary: z.string(),
});
export type BlastRadius = z.infer<typeof BlastRadius>;

// ---- Risks ----
export const RiskSeverity = z.enum(['high', 'medium', 'low']);
export type RiskSeverity = z.infer<typeof RiskSeverity>;

export const RiskKind = z.enum(['security', 'db_migration', 'breaking_api', 'perf', 'deps', 'other']);
export type RiskKind = z.infer<typeof RiskKind>;

export const Risk = z.object({
  kind: RiskKind,
  title: z.string(),
  explanation: z.string(),
  severity: RiskSeverity,
  file_refs: z.array(z.string()),
});
export type Risk = z.infer<typeof Risk>;

export const Risks = z.object({
  risks: z.array(Risk),
});
export type Risks = z.infer<typeof Risks>;

// ---- PR History ----
export const PrHistoryItem = z.object({
  pr_number: z.number().int(),
  title: z.string(),
  merged_at: z.string(),
  author: z.string(),
  files_overlap: z.array(z.string()),
  notes: z.string(),
});
export type PrHistoryItem = z.infer<typeof PrHistoryItem>;

export const PrHistory = z.object({
  history: z.array(PrHistoryItem),
});
export type PrHistory = z.infer<typeof PrHistory>;

// ---- Smart Diff ----
export const SmartDiffRole = z.enum(['core', 'tests', 'wiring', 'docs', 'boilerplate']);
export type SmartDiffRole = z.infer<typeof SmartDiffRole>;

export const SmartDiffFile = z.object({
  path: z.string(),
  pseudocode_summary: z.string().nullish(),
  additions: z.number().int(),
  deletions: z.number().int(),
  finding_lines: z.array(z.number().int()),
});
export type SmartDiffFile = z.infer<typeof SmartDiffFile>;

export const SmartDiffGroup = z.object({
  role: SmartDiffRole,
  files: z.array(SmartDiffFile),
});
export type SmartDiffGroup = z.infer<typeof SmartDiffGroup>;

export const ProposedSplit = z.object({
  name: z.string(),
  files: z.array(z.string()),
});
export type ProposedSplit = z.infer<typeof ProposedSplit>;

export const SmartDiff = z.object({
  groups: z.array(SmartDiffGroup),
  split_suggestion: z.object({
    too_big: z.boolean(),
    total_lines: z.number().int(),
    proposed_splits: z.array(ProposedSplit),
  }),
});
export type SmartDiff = z.infer<typeof SmartDiff>;

// ---- PR Brief ----
export const ReviewFocusItem = z.object({
  file: z.string(),
  /** A line of the new version, or for a file of the Blast Radius map a line at `indexed_sha`. */
  line: z.number().int(),
  reason: z.string(),
});
export type ReviewFocusItem = z.infer<typeof ReviewFocusItem>;

/** What the PR does and why, its risks, and which lines to read first. */
export const PrBrief = z.object({
  summary: z.string(),
  risks: z.array(Risk),
  review_focus: z.array(ReviewFocusItem),
});
export type PrBrief = z.infer<typeof PrBrief>;

export const BriefInput = z.enum([
  'intent',
  'blast',
  'description',
  'issue',
  'files',
  'line_ranges',
  'callers',
  'document',
]);
export type BriefInput = z.infer<typeof BriefInput>;

export const BriefGapReason = z.enum([
  'missing',
  'incomplete',
  'outdated',
  'shortened',
  'left_out',
  'too_large',
  'empty',
]);
export type BriefGapReason = z.infer<typeof BriefGapReason>;

/** An input that the model didn't get, or not completely. */
export const BriefGap = z.object({
  input: BriefInput,
  reason: BriefGapReason,
  /** "#12" for an issue, the path for a document, otherwise null. */
  label: z.string().nullable(),
  /** How many of `total` files are covered; null where counting makes no sense. */
  included: z.number().int().nullable(),
  total: z.number().int().nullable(),
});
export type BriefGap = z.infer<typeof BriefGap>;

/** A saved brief, with what it was generated from and what it cost. */
export const PrBriefRecord = PrBrief.extend({
  /** How many the model named, before any check. */
  risks_named: z.number().int(),
  review_focus_named: z.number().int(),
  gaps: z.array(BriefGap),
  /** The files of this brief that are only in the Blast Radius map. */
  map_files: z.array(z.string()),
  /** The PR's newest commit when the brief was generated. */
  head_sha: z.string(),
  /** The commit of the map's lines; null when unknown. */
  indexed_sha: z.string().nullable(),
  provider: z.string(),
  model: z.string(),
  tokens_in: z.number().int().nullable(),
  tokens_out: z.number().int().nullable(),
  cost_usd: z.number().nullable(),
  /** ISO date. */
  generated_at: z.string(),
});
export type PrBriefRecord = z.infer<typeof PrBriefRecord>;

/** Response of `GET` and `POST /pulls/:id/brief`. */
export const PrBriefState = z.object({
  brief: PrBriefRecord.nullable(),
  is_outdated: z.boolean(),
  is_generating: z.boolean(),
});
export type PrBriefState = z.infer<typeof PrBriefState>;
