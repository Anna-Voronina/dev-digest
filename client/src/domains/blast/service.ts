import type { BlastRadiusResponse, PrHistoryResponse } from "@devdigest/shared";
import { api } from "@/lib/api";

/** What the PR's changed files may affect. The server reads its saved index, without a model call. */
export function fetchBlastRadius(prId: string): Promise<BlastRadiusResponse> {
  return api.get<BlastRadiusResponse>(`/pulls/${prId}/blast`);
}

/** Merged PRs that changed the same files. The server asks GitHub. */
export function fetchPrHistory(prId: string): Promise<PrHistoryResponse> {
  return api.get<PrHistoryResponse>(`/pulls/${prId}/history`);
}
