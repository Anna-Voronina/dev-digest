import { z } from 'zod';
import {
  PrBriefRecord,
  RiskKind,
  RiskSeverity,
  type BriefGap,
  type ChatMessage,
  type DocumentProblem,
  type IntentConfidence,
  type PrBrief,
  type SmartDiffRole,
} from '@devdigest/shared';

/**
 * What the model must return. Every field is required, because strict structured output
 * doesn't support optional ones; it doesn't support lengths either, so they are cut in code.
 */
export const BriefAnswer = z.object({
  summary: z.string().describe('What the pull request does and why, in two or three sentences.'),
  risks: z
    .array(
      z.object({
        kind: z.string().describe(`One of: ${RiskKind.options.join(', ')}.`),
        title: z.string().describe('The risk in a few words.'),
        explanation: z.string().describe('What could go wrong, how, and what to check.'),
        severity: RiskSeverity.describe('How much harm the risk can do.'),
        file_refs: z
          .array(z.string())
          .describe('Paths of the files the risk is about, copied from the facts.'),
      }),
    )
    .describe('What could go wrong because of this change.'),
  review_focus: z
    .array(
      z.object({
        file: z.string().describe('A path, copied from the changed files or caller files.'),
        line: z.number().int().describe('A line number that the facts give for this file.'),
        reason: z.string().describe('What to check there.'),
      }),
    )
    .describe('The places to read first, the most important one first.'),
});
export type BriefAnswer = z.infer<typeof BriefAnswer>;

/** A brief as it is saved, with the hash of the PR version it was generated from. */
export const SavedBrief = PrBriefRecord.extend({ input_hash: z.string() });
export type SavedBrief = z.infer<typeof SavedBrief>;

export interface BriefPrFile {
  path: string;
  patch: string | null;
  additions: number;
  deletions: number;
}

/** A pull request as this module sees it. */
export interface BriefPr {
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
  repo: {
    id: string;
    owner: string;
    name: string;
    defaultBranch: string;
    /** Null until the repository is cloned. */
    clonePath: string | null;
  };
  files: BriefPrFile[];
}

/** Lines of the new version of a file, both ends included. */
export interface LineRange {
  start: number;
  end: number;
}

/** One changed file as the model may know it: never its patch. */
export interface BriefFileFact {
  path: string;
  role: SmartDiffRole;
  additions: number;
  deletions: number;
  ranges: LineRange[];
  /** True when lines changed, but GitHub sent no diff to take the ranges from. */
  isDiffMissing: boolean;
}

/** A file of the Blast Radius map that calls changed code, with the lines of its calls. */
export interface CallerFile {
  path: string;
  lines: number[];
}

/** The map as the brief uses it: with every caller line, and the commit they belong to. */
export type BriefMap = NonNullable<BriefFacts['map']> & { indexedSha: string | null };

/** Everything a brief can be made from, before it is shortened to the limit. */
export interface BriefFacts {
  title: string;
  body: string | null;
  /** Null when there is none, or it couldn't be read. */
  intent: {
    summary: string;
    inScope: string[];
    outOfScope: string[];
    confidence: IntentConfidence;
    isOutdated: boolean;
  } | null;
  /** Null when there is no usable map. `callers` is in the map's order. */
  map: { summary: string; isIncomplete: boolean; callers: CallerFile[] } | null;
  files: BriefFileFact[];
  /** How many files GitHub says changed. */
  filesCount: number;
  /** Null when the description mentions no issue; `text` is null when it couldn't be loaded. */
  issue: { label: string; text: string | null } | null;
  /** Null when the attached documents couldn't be read at all. */
  documents: {
    sent: { path: string; text: string }[];
    skipped: { path: string; reason: DocumentProblem }[];
  } | null;
}

/** The model call's input, within the limit. */
export interface BriefInputResult {
  messages: ChatMessage[];
  /** Each part of the input with its estimated tokens, for the log. Names are fixed texts. */
  parts: { name: string; tokens: number }[];
  totalTokens: number;
  gaps: BriefGap[];
}

/** The model's answer after the checks of files and lines. */
export interface CheckedAnswer extends PrBrief {
  risksNamed: number;
  reviewFocusNamed: number;
  /** The files of this brief that are only in the Blast Radius map. */
  mapFiles: string[];
  removedRisks: number;
  removedFocusItems: number;
  correctedLines: number;
}
