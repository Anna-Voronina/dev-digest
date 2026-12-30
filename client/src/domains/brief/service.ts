import type { PrBriefState } from "@devdigest/shared";
import { api } from "@/lib/api";

/** The saved brief and its state. Never calls GitHub or a model. */
export function fetchPrBrief(prId: string): Promise<PrBriefState> {
  return api.get<PrBriefState>(`/pulls/${prId}/brief`);
}

/** Generates the brief with one model call. Answers when it is saved, which can take over a minute. */
export function generatePrBrief(prId: string): Promise<PrBriefState> {
  return api.post<PrBriefState>(`/pulls/${prId}/brief`);
}
