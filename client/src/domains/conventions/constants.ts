import type { ConventionStatus } from "@devdigest/shared";

/*
 * Limits restated from the contract (`CONVENTION_RULE_MAX` and `evidence_files`
 * in `@devdigest/shared`): runtime values from that package don't resolve in the
 * Next build. `constants.test.ts` fails when they drift.
 */
export const CONVENTION_RULE_MAX = 300;
export const EVIDENCE_FILES_MAX = 100;

/** Name a skill made from conventions starts with; the user can change it. */
export const CONVENTION_SKILL_NAME = "repo-conventions";

/**
 * Description a skill made from conventions starts with. The reviewer reads it
 * first, as an instruction (see docs/specs/skills.md), so it isn't UI text.
 */
export const CONVENTION_SKILL_DESCRIPTION =
  "Flag code that breaks the house conventions below as a SUGGESTION, or a WARNING if it spreads the wrong pattern to new files. Name the convention and cite the file and line. Don't flag code the change didn't touch.";

/** First paragraph of the skill body. It goes to the reviewer model, so it isn't UI text. */
export const CONVENTION_SKILL_INTRO =
  "House conventions detected in this repo. Flag changes that violate any rule below and cite the offending `file:line`.";

/** Lines of a snippet shown before "Show all". The server keeps up to 20. */
export const EVIDENCE_PREVIEW_LINES = 10;

/** Section for conventions the model gave no category. */
export const FALLBACK_CATEGORY = "general";

/**
 * Message keys (`conventions` namespace) of the status tabs, in tab order. A
 * `Record` over the contract's statuses, so a new status breaks the build here.
 */
export const CONVENTION_TAB_LABEL_KEYS: Record<ConventionStatus, string> = {
  pending: "tabs.pending",
  accepted: "tabs.accepted",
  rejected: "tabs.rejected",
};

/** The status tabs, in order; the first is the default. */
export const CONVENTION_TABS = Object.keys(CONVENTION_TAB_LABEL_KEYS) as ConventionStatus[];

/** Message keys (`conventions` namespace) shown when a tab has no conventions. */
export const CONVENTION_EMPTY_TAB_KEYS: Record<ConventionStatus, string> = {
  pending: "tabs.empty.pending",
  accepted: "tabs.empty.accepted",
  rejected: "tabs.empty.rejected",
};
