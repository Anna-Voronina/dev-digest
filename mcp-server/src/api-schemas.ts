/**
 * The API's answers, limited to the fields this server uses. Zod drops every
 * other field, such as an agent's system prompt or a convention's code snippet.
 */
import { z } from 'zod';

export const SEVERITIES = ['CRITICAL', 'WARNING', 'SUGGESTION'] as const;

/** Why the API says a blast radius may be incomplete. */
export const BLAST_REASONS = ['flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data'] as const;

const idSchema = z.string().min(1);

export const agentsSchema = z.array(
  z.object({
    id: idSchema,
    name: z.string(),
    description: z.string(),
    model: z.string(),
    enabled: z.boolean(),
  }),
);

export const reposSchema = z.array(
  z.object({
    id: idSchema,
    full_name: z.string(),
  }),
);

export const pullsSchema = z.array(
  z.object({
    id: idSchema.nullish(),
    number: z.number().int(),
    /** The API's review status, such as `needs_review`. */
    status: z.string(),
  }),
);

export const conventionsSchema = z.object({
  candidates: z.array(
    z.object({
      rule: z.string(),
      category: z.string(),
      evidence_path: z.string(),
      evidence_start_line: z.number().int(),
      evidence_end_line: z.number().int(),
      status: z.enum(['pending', 'accepted', 'rejected']),
    }),
  ),
  /** Only whether the repo was ever scanned matters here. */
  last_scan: z.object({}).nullable(),
});

export const activeRunsSchema = z.array(
  z.object({
    run_id: idSchema,
    agent_id: z.string().nullable(),
    agent_name: z.string().nullable(),
    ran_at: z.string().nullish(),
  }),
);

/** A PR's run history. The API also sends each run's error text, which is left out on purpose. */
export const pullRunsSchema = z.array(
  z.object({
    run_id: idSchema,
    agent_name: z.string().nullable(),
    status: z.string().nullable(),
    ran_at: z.string().nullish(),
  }),
);

export const startedReviewSchema = z.object({
  runs: z.array(z.object({ run_id: idSchema })).min(1),
});

const findingSchema = z.object({
  severity: z.enum(SEVERITIES),
  category: z.string(),
  title: z.string(),
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  rationale: z.string(),
  suggestion: z.string().nullable(),
  dismissed_at: z.string().nullable(),
});

export const runResultSchema = z.object({
  run_id: idSchema,
  agent_name: z.string().nullable(),
  status: z.string().nullable(),
  review: z
    .object({
      verdict: z.string().nullable(),
      summary: z.string().nullable(),
      score: z.number().nullable(),
      findings: z.array(findingSchema),
    })
    .nullable(),
});

export const reviewsSchema = z.array(
  z.object({
    run_id: idSchema.nullable(),
    agent_name: z.string().nullish(),
    kind: z.enum(['summary', 'review']),
    verdict: z.string().nullable(),
    score: z.number().nullable(),
    created_at: z.string(),
    /** The API's mark for the latest review of each agent. */
    is_latest_round: z.boolean(),
    findings: z.array(findingSchema.pick({ severity: true, dismissed_at: true })),
  }),
);

/** Only that the API loaded the PR matters here, so every field is dropped. */
export const pullDetailSchema = z.object({});

const blastSymbolSchema = z.object({
  symbol: z.string(),
  file: z.string(),
  /** All callers, also those above the API's limit, which `callers` leaves out. */
  caller_count: z.number().int(),
  callers: z.array(
    z.object({
      name: z.string(),
      file: z.string(),
      line: z.number().int(),
      is_test: z.boolean(),
    }),
  ),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
});

export const blastRadiusSchema = z.object({
  changed_symbols: z.array(z.object({ name: z.string(), file: z.string() })),
  /** Only the symbols with callers, most important first. */
  downstream: z.array(blastSymbolSchema),
  totals: z.object({
    symbols: z.number().int(),
    callers: z.number().int(),
    endpoints: z.number().int(),
    crons: z.number().int(),
  }),
  degraded: z.boolean(),
  reason: z.enum(BLAST_REASONS).nullable(),
  indexed_sha: z.string().nullable(),
  coverage: z.object({
    files_total: z.number().int(),
    files_saved: z.number().int(),
    files_not_indexed: z.number().int(),
  }),
});

export type Agent = z.infer<typeof agentsSchema>[number];
export type Repo = z.infer<typeof reposSchema>[number];
export type Pull = z.infer<typeof pullsSchema>[number];
export type ConventionsOverview = z.infer<typeof conventionsSchema>;
export type ActiveRun = z.infer<typeof activeRunsSchema>[number];
export type PullRun = z.infer<typeof pullRunsSchema>[number];
export type StartedReview = z.infer<typeof startedReviewSchema>;
export type Review = z.infer<typeof reviewsSchema>[number];
export type RunResult = z.infer<typeof runResultSchema>;
export type RunFinding = z.infer<typeof findingSchema>;
export type BlastRadius = z.infer<typeof blastRadiusSchema>;
export type BlastReasonType = (typeof BLAST_REASONS)[number];
export type SeverityType = (typeof SEVERITIES)[number];
