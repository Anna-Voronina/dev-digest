import type { PrIntentRecord } from "@devdigest/shared";
import type { LowConfidenceReasonType } from "./types";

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
