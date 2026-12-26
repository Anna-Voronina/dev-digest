import type { Intent, IntentConfidence, ScopedFinding } from '@devdigest/shared';

/**
 * Scope filter. The model only labels each finding against the PR intent; this
 * code decides what is hidden. The PR author writes the text the intent comes
 * from, so a manipulated scope must never hide a serious finding.
 */

/** The PR intent as a review gets it. */
export type ReviewIntent = Intent & { confidence: IntentConfidence };

export interface ScopeFilterResult {
  /** Findings that stay visible, in their original order. */
  kept: ScopedFinding[];
  /** Minor findings outside the scope. */
  hidden: ScopedFinding[];
  /** Repeats of an out-of-scope finding that is in `kept`. */
  duplicates: ScopedFinding[];
}

const SEVERITY_RANK: Record<ScopedFinding['severity'], number> = {
  CRITICAL: 2,
  WARNING: 1,
  SUGGESTION: 0,
};

/** Whether the intent can be trusted enough to label findings and hide some of them. */
export function shouldLabelScope(intent: ReviewIntent | undefined): boolean {
  return intent?.confidence === 'high' || intent?.confidence === 'medium';
}

/** Critical findings, bug warnings, security findings and leaked secrets are never hidden. */
function isProtected(finding: ScopedFinding): boolean {
  return (
    finding.severity === 'CRITICAL' ||
    (finding.category === 'bug' && finding.severity === 'WARNING') ||
    finding.category === 'security' ||
    finding.kind === 'secret_leak' ||
    finding.kind === 'lethal_trifecta'
  );
}

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().split(/\s+/).join(' ');
}

/**
 * A repeat must match in everything compared here, so a different problem is
 * never removed: not one on the same lines, and not one with the same title.
 */
function isSameSignal(first: ScopedFinding, second: ScopedFinding): boolean {
  if (first.file !== second.file || first.category !== second.category) {
    return false;
  }

  if ((first.kind ?? 'finding') !== (second.kind ?? 'finding')) {
    return false;
  }

  const hasSameLines = first.start_line === second.start_line && first.end_line === second.end_line;

  return hasSameLines && normalizeTitle(first.title) === normalizeTitle(second.title);
}

/** The repeats among these findings. The most severe, then most confident, then first one isn't one. */
function findDuplicates(findings: ScopedFinding[]): Set<ScopedFinding> {
  // The sort is stable, so equal findings stay in their original order.
  const ranked = [...findings].sort((first, second) => {
    return (
      SEVERITY_RANK[second.severity] - SEVERITY_RANK[first.severity] ||
      second.confidence - first.confidence
    );
  });
  const originals: ScopedFinding[] = [];
  const duplicates = new Set<ScopedFinding>();

  for (const finding of ranked) {
    const isRepeat = originals.some((original) => {
      return isSameSignal(original, finding);
    });

    if (isRepeat) {
      duplicates.add(finding);
    } else {
      originals.push(finding);
    }
  }

  return duplicates;
}

/**
 * Hide minor out-of-scope findings and keep the serious ones once. Findings in
 * scope, unclear or without a label are never touched.
 */
export function filterByScope(findings: ScopedFinding[]): ScopeFilterResult {
  const hidden = findings.filter((finding) => {
    return finding.scope === 'out_of_scope' && !isProtected(finding);
  });
  const duplicates = findDuplicates(
    findings.filter((finding) => {
      return finding.scope === 'out_of_scope' && isProtected(finding);
    }),
  );
  const hiddenSet = new Set(hidden);

  return {
    kept: findings.filter((finding) => {
      return !hiddenSet.has(finding) && !duplicates.has(finding);
    }),
    hidden,
    duplicates: findings.filter((finding) => {
      return duplicates.has(finding);
    }),
  };
}
