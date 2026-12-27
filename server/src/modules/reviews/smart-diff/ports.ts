import type { SmartDiffPrFile, SmartDiffReview } from './types.js';

/** Reads the saved PR data the smart diff is built from. */
export interface SmartDiffReader {
  getPull(workspaceId: string, prId: string): Promise<{ id: string } | undefined>;
  /** Not scoped by workspace: check the PR with `getPull` first. */
  getPrFileStats(prId: string): Promise<SmartDiffPrFile[]>;
  /** Newest first. Not scoped by workspace: check the PR with `getPull` first. */
  listReviewFindingLines(prId: string): Promise<SmartDiffReview[]>;
}
