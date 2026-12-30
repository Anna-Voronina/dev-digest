import { z } from 'zod';
import { ScopedFinding, Verdict } from './findings.js';
import {
  BlastCaller,
  BlastRadius,
  DownstreamImpact,
  Intent,
  IntentConfidence,
  IntentSource,
  PrHistory,
  SmartDiff,
} from './brief.js';

/**
 * A2 — Review-Core API surface contracts. These extend the core
 * Review/Finding/Intent/SmartDiff contracts with the persisted/transport shapes
 * the reviewer endpoints return. A2 owns this file; the barrel re-exports it.
 *
 * Distinct from `Finding` (the raw LLM-output unit): `FindingRecord` adds the
 * persisted row identity + action timestamps so the UI can render accept/dismiss
 * state and the `review_id` it belongs to.
 */

export const FindingRecord = ScopedFinding.extend({
  review_id: z.string(),
  accepted_at: z.string().nullable(),
  dismissed_at: z.string().nullable(),
});
export type FindingRecord = z.infer<typeof FindingRecord>;

/** A persisted review with its kept findings + grounding summary. */
export const ReviewRecord = z.object({
  id: z.string(),
  pr_id: z.string(),
  agent_id: z.string().nullable(),
  run_id: z.string().nullable(),
  agent_name: z.string().nullish(),
  kind: z.enum(['summary', 'review']),
  verdict: Verdict.nullable(),
  summary: z.string().nullable(),
  score: z.number().int().nullable(),
  model: z.string().nullable(),
  grounding: z.string().nullish(),
  created_at: z.string(),
  /** One of its PR's latest round: the newest review of each agent. Always false for `kind: 'summary'`. */
  is_latest_round: z.boolean(),
  findings: z.array(FindingRecord),
});
export type ReviewRecord = z.infer<typeof ReviewRecord>;

/**
 * Response of `POST /pulls/:id/review`. Each requested agent produces a run that
 * streams over SSE at `/runs/:runId/events`; clients subscribe per run. The
 * persisted reviews are also returned once the (synchronous) run completes.
 */
export const ReviewRunTarget = z.object({
  run_id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
});
export type ReviewRunTarget = z.infer<typeof ReviewRunTarget>;

export const ReviewRunResponse = z.object({
  pr_id: z.string(),
  runs: z.array(ReviewRunTarget),
  reviews: z.array(ReviewRecord),
});
export type ReviewRunResponse = z.infer<typeof ReviewRunResponse>;

/** Intent persisted for a PR: the Intent plus what it was based on and which model wrote it. */
export const PrIntentRecord = Intent.extend({
  pr_id: z.string(),
  confidence: IntentConfidence,
  sources: z.array(IntentSource),
  provider: z.string(),
  model: z.string(),
  /** ISO date. */
  generated_at: z.string(),
});
export type PrIntentRecord = z.infer<typeof PrIntentRecord>;

/** Response of `GET` and `POST /pulls/:id/intent`. */
export const PrIntentState = z.object({
  intent: PrIntentRecord.nullable(),
  /** The PR changed since the intent was generated; false when `intent` is null. */
  is_outdated: z.boolean(),
  /** A review is preparing the intent, or a request is generating it. */
  is_generating: z.boolean(),
});
export type PrIntentState = z.infer<typeof PrIntentState>;

/** Smart-diff response for a PR (the SmartDiff). */
export const SmartDiffResponse = SmartDiff;
export type SmartDiffResponse = z.infer<typeof SmartDiffResponse>;

/** Why the map may be incomplete. The values are those of repo-intel's `DegradedReason`. */
export const BlastDegradedReason = z.enum([
  'flag_off',
  'index_failed',
  'index_partial',
  'repo_too_large',
  'no_data',
]);
export type BlastDegradedReason = z.infer<typeof BlastDegradedReason>;

/** A caller, with the endpoints and cron jobs reached through its file. */
export const BlastCallerImpact = BlastCaller.extend({
  is_test: z.boolean(),
  endpoints: z.array(z.string()),
  crons: z.array(z.string()),
});
export type BlastCallerImpact = z.infer<typeof BlastCallerImpact>;

/** One changed symbol with callers. `callers` is limited, `caller_count` is not. */
export const BlastSymbolImpact = DownstreamImpact.extend({
  file: z.string(),
  callers: z.array(BlastCallerImpact),
  caller_count: z.number().int(),
});
export type BlastSymbolImpact = z.infer<typeof BlastSymbolImpact>;

/** Response of `GET /pulls/:id/blast`. `downstream` has only the symbols with callers, most important first. */
export const BlastRadiusResponse = BlastRadius.extend({
  downstream: z.array(BlastSymbolImpact),
  totals: z.object({
    symbols: z.number().int(),
    callers: z.number().int(),
    endpoints: z.number().int(),
    crons: z.number().int(),
  }),
  degraded: z.boolean(),
  /** Set only when `degraded` is true. */
  reason: BlastDegradedReason.nullable(),
  /** The commit that file lines belong to; null when unknown. */
  indexed_sha: z.string().nullable(),
  coverage: z.object({
    /** Files the PR has on GitHub. */
    files_total: z.number().int(),
    /** Files of the PR that are saved in DevDigest. */
    files_saved: z.number().int(),
    /** Saved code files that the index doesn't have. */
    files_not_indexed: z.number().int(),
  }),
});
export type BlastRadiusResponse = z.infer<typeof BlastRadiusResponse>;

/** Response of `GET /pulls/:id/history`: merged PRs that changed the same files, newest first. */
export const PrHistoryResponse = PrHistory.extend({
  files_checked: z.number().int(),
  files_total: z.number().int(),
});
export type PrHistoryResponse = z.infer<typeof PrHistoryResponse>;
