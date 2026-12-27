import type { Severity, SmartDiffRole } from "@devdigest/shared";

/** Orders of the files on Files changed; the first is the default. */
export const DIFF_ORDERS = ["smart", "original"] as const;
export type DiffOrderType = (typeof DIFF_ORDERS)[number];

/**
 * Message keys (`prReview` namespace) and color of each file role. A `Record` over
 * the contract's roles, so a new role breaks the build here. The order of the
 * groups comes from the server's response, not from this object.
 */
export const SMART_DIFF_ROLE_META: Record<SmartDiffRole, { labelKey: string; descriptionKey: string; color: string }> = {
  core: { labelKey: "smartDiff.coreLabel", descriptionKey: "smartDiff.coreDescription", color: "var(--accent)" },
  tests: { labelKey: "smartDiff.testsLabel", descriptionKey: "smartDiff.testsDescription", color: "var(--ok)" },
  wiring: { labelKey: "smartDiff.wiringLabel", descriptionKey: "smartDiff.wiringDescription", color: "var(--warn)" },
  docs: { labelKey: "smartDiff.docsLabel", descriptionKey: "smartDiff.docsDescription", color: "var(--text-secondary)" },
  boilerplate: {
    labelKey: "smartDiff.boilerplateLabel",
    descriptionKey: "smartDiff.boilerplateDescription",
    color: "var(--text-muted)",
  },
};

/** Groups that start closed. */
export const COLLAPSED_ROLES: readonly SmartDiffRole[] = ["docs", "boilerplate"];

/** Message keys (`prReview` namespace) of the label on a line with a finding. */
export const SEVERITY_MARK_KEYS: Record<Severity, string> = {
  CRITICAL: "smartDiff.markBlocker",
  WARNING: "smartDiff.markWarning",
  SUGGESTION: "smartDiff.markSuggestion",
};
