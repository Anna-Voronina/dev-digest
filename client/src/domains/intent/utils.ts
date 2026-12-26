import type { PrIntentRecord } from "@devdigest/shared";
import type { LowConfidenceReasonType } from "./types";

/** Whether an intent's `generated_at` is later than a moment given in epoch milliseconds. */
export function isGeneratedAfter(generatedAt: string | null, moment: number): boolean {
  return generatedAt !== null && Date.parse(generatedAt) > moment;
}

/**
 * Why an intent has low confidence. Follows `limitConfidence` in the server's intent
 * module: when neither of its two limits applies, the model itself was unsure.
 */
export function getLowConfidenceReason({
  sources,
  in_scope: inScope,
}: Pick<PrIntentRecord, "sources" | "in_scope">): LowConfidenceReasonType {
  const hasDescriptionOrReference = sources.some((source) => {
    return source.kind !== "title" && source.kind !== "files" && source.status !== "missing";
  });

  if (!hasDescriptionOrReference) {
    return "no_sources";
  }

  return inScope.length === 0 ? "empty_scope" : "model_unsure";
}
