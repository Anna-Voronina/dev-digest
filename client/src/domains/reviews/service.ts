import type { SmartDiffResponse } from "@devdigest/shared";
import { api } from "@/lib/api";

/** A PR's files grouped by role. The server works it out from the saved files, without a model call. */
export function fetchSmartDiff(prId: string): Promise<SmartDiffResponse> {
  return api.get<SmartDiffResponse>(`/pulls/${prId}/smart-diff`);
}
