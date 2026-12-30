import type { DocumentProblem, DocumentType, ReviewStrategy } from "@devdigest/shared";

/** An agent's documents above this total are worth a warning. Saving stays possible. */
export const DOCUMENT_SOFT_CAP_TOKENS = 4_000;

/** The two ways to show a document's text, in the order of the switch. */
export const DOCUMENT_VIEWS = ["preview", "raw"] as const;

/** How a document's text is shown: formatted, or exactly as a review sends it. */
export type DocumentViewType = (typeof DOCUMENT_VIEWS)[number];

/** Message keys in the `context` namespace. */
export const DOCUMENT_VIEW_LABEL_KEYS: Record<DocumentViewType, string> = {
  preview: "document.view.preview",
  raw: "document.view.raw",
};

/** Message keys in the `context` namespace. */
export const DOCUMENT_TYPE_LABEL_KEYS: Record<DocumentType, string> = {
  specs: "document.type.specs",
  docs: "document.type.docs",
  insights: "document.type.insights",
  other: "document.type.other",
};

export const DOCUMENT_TYPE_COLORS: Record<DocumentType, string> = {
  specs: "var(--accent)",
  docs: "#10b981",
  insights: "#f59e0b",
  other: "#999999",
};

/** Message keys in the `context` namespace. */
export const DOCUMENT_PROBLEM_LABEL_KEYS: Record<DocumentProblem, string> = {
  missing: "document.problem.missing",
  too_large: "document.problem.too_large",
  empty: "document.problem.empty",
};

/** The note under an agent's total, as a message key in `context`; a single pass has none. */
export const SEND_NOTE_KEYS: Record<ReviewStrategy, string | null> = {
  "single-pass": null,
  "map-reduce": "tab.sendNote.map-reduce",
  auto: "tab.sendNote.auto",
};
