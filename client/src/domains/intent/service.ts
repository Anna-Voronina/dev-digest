import type { PrIntentState } from "@devdigest/shared";
import { api } from "@/lib/api";

export function fetchPrIntent(prId: string): Promise<PrIntentState> {
  return api.get<PrIntentState>(`/pulls/${prId}/intent`);
}

/** Generates the intent with one model call. Answers when it is saved, which can take over a minute. */
export function generatePrIntent(prId: string): Promise<PrIntentState> {
  return api.post<PrIntentState>(`/pulls/${prId}/intent`);
}
