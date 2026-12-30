import type {
  ChangeAttachmentsInput,
  ProjectAttachments,
  ProjectDocuments,
  ProjectDocumentText,
  SetAttachmentsInput,
} from "@devdigest/shared";
import { api } from "@/lib/api";
import type { ISetAgentAttachmentsInput, ISetSkillAttachmentsInput } from "./types";

export function fetchDocuments(repoId: string): Promise<ProjectDocuments> {
  return api.get<ProjectDocuments>(`/repos/${repoId}/documents`);
}

export function fetchDocumentText(repoId: string, path: string): Promise<ProjectDocumentText> {
  return api.get<ProjectDocumentText>(`/repos/${repoId}/documents/text?path=${encodeURIComponent(path)}`);
}

export function fetchAttachments(repoId: string): Promise<ProjectAttachments> {
  return api.get<ProjectAttachments>(`/repos/${repoId}/attachments`);
}

export function setAgentAttachments(
  repoId: string,
  { agentId, paths }: ISetAgentAttachmentsInput,
): Promise<ProjectAttachments> {
  const body: SetAttachmentsInput = { paths };

  return api.put<ProjectAttachments>(`/repos/${repoId}/agents/${agentId}/attachments`, body);
}

export function setSkillAttachments(
  repoId: string,
  { skillId, paths }: ISetSkillAttachmentsInput,
): Promise<ProjectAttachments> {
  const body: SetAttachmentsInput = { paths };

  return api.put<ProjectAttachments>(`/repos/${repoId}/skills/${skillId}/attachments`, body);
}

export function changeAttachments(repoId: string, input: ChangeAttachmentsInput): Promise<ProjectAttachments> {
  return api.post<ProjectAttachments>(`/repos/${repoId}/attachments/changes`, input);
}
