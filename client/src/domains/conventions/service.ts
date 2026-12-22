import type { ConventionCandidate, ConventionsOverview } from "@devdigest/shared";
import { api } from "@/lib/api";
import type { IUpdateConventionVariables } from "./types";

export function fetchConventions(repoId: string): Promise<ConventionsOverview> {
  return api.get<ConventionsOverview>(`/repos/${repoId}/conventions`);
}

/** Scans the repo with one model call. Answers when the scan is done, which can take a minute or two. */
export function extractConventions(repoId: string): Promise<ConventionsOverview> {
  return api.post<ConventionsOverview>(`/repos/${repoId}/conventions/extract`);
}

export function updateConvention({ id, patch }: IUpdateConventionVariables): Promise<ConventionCandidate> {
  return api.put<ConventionCandidate>(`/conventions/${id}`, patch);
}
