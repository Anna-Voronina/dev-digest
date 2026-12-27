/** A saved file of a PR, as the smart diff needs it. */
export interface SmartDiffPrFile {
  path: string;
  additions: number;
  deletions: number;
}

/** A saved review of a PR with its findings. */
export interface SmartDiffReview {
  review: { id: string; prId: string; agentId: string | null; kind: 'summary' | 'review' };
  findings: { file: string; startLine: number; dismissedAt: Date | null }[];
}
