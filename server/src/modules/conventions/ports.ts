import type {
  ConventionCandidate,
  ConventionsOverview,
  FeatureModelChoice,
  FeatureModelId,
} from '@devdigest/shared';
import type { ConventionPatch, ConventionRepo, ScanResult } from './types.js';

/** Storage for a repo's conventions. Every method is scoped by workspace. */
export interface ConventionStore {
  findRepo(workspaceId: string, repoId: string): Promise<ConventionRepo | undefined>;

  /** All candidates, highest confidence first, and the last scan. Undefined when the repo doesn't exist. */
  getOverview(workspaceId: string, repoId: string): Promise<ConventionsOverview | undefined>;

  /**
   * Replace the repo's pending candidates with the scan's and record the scan,
   * all in one transaction. Accepted and rejected candidates stay; `scan.selectNew`
   * gets them and returns the candidates to insert. Returns how many were saved.
   */
  saveScan(workspaceId: string, repoId: string, scan: ScanResult): Promise<number>;

  updateConvention(
    workspaceId: string,
    conventionId: string,
    patch: ConventionPatch,
  ): Promise<ConventionCandidate | undefined>;
}

/** Picks the files worth sampling. Empty when the repo isn't indexed. */
export interface SamplePathReader {
  getConventionSamples(repoId: string, count: number): Promise<string[]>;
}

/** The commit the repo's clone is at (`git rev-parse HEAD`). */
export type HeadCommitReader = (repo: { owner: string; name: string }) => Promise<string>;

/** Reads one file of a clone, or null when it is missing, too big or outside the clone. */
export type CloneFileReader = (clonePath: string, path: string) => Promise<string | null>;

/** The provider and model a workspace uses for a feature. */
export interface FeatureModelReader {
  resolve(workspaceId: string, featureId: FeatureModelId): Promise<FeatureModelChoice>;
}

export interface ScanLogger {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
}
