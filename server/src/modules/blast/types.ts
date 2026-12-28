import type { BlastDegradedReason } from '@devdigest/shared';

/** The PR a blast radius is made for, with its saved files. */
export interface BlastPr {
  id: string;
  number: number;
  /** Files the PR has on GitHub; not all of them may be saved. */
  filesCount: number;
  repoId: string;
  repo: { owner: string; name: string };
  files: { path: string; additions: number; deletions: number }[];
}

/** The parts of repo-intel's `BlastResult` that this module reads. */
export interface IndexBlast {
  /** One per declaring file and name. `callerCount` is taken before the limit per symbol. */
  changedSymbols: { file: string; name: string; kind: string; callerCount: number }[];
  callers: {
    file: string;
    /** The function that contains the reference. */
    symbol: string;
    viaSymbol: string;
    viaFile: string;
    line: number;
    rank: number;
    isTest: boolean;
  }[];
  /** By caller file; a file that reaches nothing has no entry. */
  factsByFile: Record<string, { endpoints: string[]; crons: string[] }>;
  indexStatus: string | null;
  indexedSha: string | null;
  notIndexedFiles: string[];
  degraded: boolean;
  reason?: BlastDegradedReason;
}
