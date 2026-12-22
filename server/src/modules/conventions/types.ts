import { z } from 'zod';
import { ConventionCandidate, type ConventionStatus } from '@devdigest/shared';

/**
 * What the model must return: the contract's own fields, without the ones the
 * server decides (id, status, line numbers). Every field is required, because
 * strict structured output doesn't support optional ones.
 */
export const ExtractedConventions = z.object({
  conventions: z.array(
    ConventionCandidate.pick({
      rule: true,
      category: true,
      evidence_path: true,
      evidence_snippet: true,
      confidence: true,
    }),
  ),
});
export type ExtractedConventions = z.infer<typeof ExtractedConventions>;
export type ExtractedConvention = ExtractedConventions['conventions'][number];

/** The repo being scanned. */
export interface ConventionRepo {
  id: string;
  owner: string;
  name: string;
  /** Null until the clone job has finished. */
  clonePath: string | null;
}

/** A file from the clone; `path` is relative to the repo root. */
export interface RepoFile {
  path: string;
  text: string;
}

/** Where a snippet was found in a file. Lines are 1-based. */
export interface EvidenceMatch {
  /** The file's own lines, not the model's copy of them. */
  snippet: string;
  startLine: number;
  endLine: number;
}

/** A candidate whose evidence was found in the repo. */
export interface VerifiedConvention {
  rule: string;
  category: string;
  evidencePath: string;
  evidenceSnippet: string;
  evidenceStartLine: number;
  evidenceEndLine: number;
  confidence: number;
}

/** The parts of a convention that make two of them the same. */
export interface ConventionIdentity {
  rule: string;
  evidencePath: string;
  evidenceSnippet: string;
}

/** What a finished scan stores. */
export interface ScanResult {
  /**
   * Picks what to save from the decided conventions as they are inside the save
   * transaction, so a decision made during the model call is respected.
   */
  selectNew: (decided: ConventionIdentity[]) => VerifiedConvention[];
  /** The clone's HEAD the files were read from; null when it couldn't be read. */
  commitSha: string | null;
  /** Source files sent to the model, without config files. */
  sampleCount: number;
  scannedAt: Date;
}

/** Any subset of what the user can change. */
export interface ConventionPatch {
  rule?: string;
  status?: ConventionStatus;
}
