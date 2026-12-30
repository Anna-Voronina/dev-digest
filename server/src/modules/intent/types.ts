import { z } from 'zod';
import {
  IntentConfidence,
  type IntentMissingReason,
  type PrIntentRecord,
} from '@devdigest/shared';

export type { ParsedReference } from '../_shared/references/types.js';

/**
 * What the model must return. Every field is required, because strict structured
 * output doesn't support optional ones; lengths are cut in code.
 */
export const IntentAnswer = z.object({
  summary: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
  confidence: IntentConfidence,
});
export type IntentAnswer = z.infer<typeof IntentAnswer>;

export interface IntentFile {
  path: string;
  patch: string | null;
}

/** A pull request as this module sees it. */
export interface IntentPr {
  id: string;
  number: number;
  title: string;
  body: string | null;
  /** Head branch. */
  branch: string;
  base: string;
  headSha: string;
  /** How many files GitHub says changed; `files` may hold fewer. */
  filesCount: number;
  repo: { owner: string; name: string; defaultBranch: string };
  files: IntentFile[];
}

/** The saved intent, with the hash of the PR version it was generated from. */
export type SavedIntent = PrIntentRecord & { inputHash: string };

/** The outcome of reading one reference. */
export type SourceRead =
  | { text: string }
  | { reason: Extract<IntentMissingReason, 'unavailable' | 'not_connected'> };
