import type { IntentMissingReason, IntentSourceKind } from '@devdigest/shared';

/** What the parser needs to know about a pull request. */
export interface ReferencePr {
  number: number;
  title: string;
  body: string | null;
  /** Head branch. */
  branch: string;
  base: string;
  repo: { owner: string; name: string; defaultBranch: string };
}

/** One thing the PR points at. */
export interface ParsedReference {
  kind: Extract<IntentSourceKind, 'issue' | 'document' | 'ticket' | 'link'>;
  /** Shown to the user: "#471", "docs/plan.md", "ENG-12" or a link's host and path. */
  label: string;
  /** What a reader needs: the issue number, the file path or the ticket ID. */
  target: string;
  /** Why it won't be read; null when it will be. */
  reason: IntentMissingReason | null;
}
