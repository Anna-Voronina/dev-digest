import type {
  DocumentProblem,
  DocumentType,
  LocalDocument,
  ProjectAttachments,
} from '@devdigest/shared';
import { estimateTokensFromLength } from '@devdigest/reviewer-core';
import { MAX_DOCUMENT_BYTES } from './constants.js';
import type { SkillDocumentList, WorkspaceAttachments } from './types.js';

/** A path is part of a primary key, and Postgres refuses an index entry over about 2.7 KB. */
const MAX_ATTACHED_PATH_BYTES = 2048;

const INSIGHTS_FILE_NAME = 'INSIGHTS.md';

/** An `INSIGHTS.md` is `insights`; any other file takes the type of its closest typed folder. */
export function getDocumentType(path: string): DocumentType {
  const parts = path.split('/');
  const fileName = parts.pop();

  if (fileName === INSIGHTS_FILE_NAME) {
    return 'insights';
  }

  const folder = parts.reverse().find(isTypedFolder);

  return folder ?? 'other';
}

/** Why a review can't use a document that was found, or null when it can. */
export function findDocumentProblem(
  document: Pick<LocalDocument, 'sizeBytes' | 'isBlank'>,
): Exclude<DocumentProblem, 'missing'> | null {
  if (document.sizeBytes > MAX_DOCUMENT_BYTES) {
    return 'too_large';
  }

  return document.isBlank ? 'empty' : null;
}

/** An estimate from the characters, or from the bytes of a file that isn't read. */
export function countDocumentTokens(
  document: Pick<LocalDocument, 'sizeBytes' | 'characters'>,
): number {
  return estimateTokensFromLength(document.characters ?? document.sizeBytes);
}

/**
 * For each path, the number of agents that have it themselves or through an active skill.
 * Each agent counts once, also when it is switched off.
 */
export function countAgentsByPath({ agents, skills }: WorkspaceAttachments): Map<string, number> {
  const pathsBySkillId = new Map(
    skills.map((skill) => {
      return [skill.id, skill.paths];
    }),
  );
  const counts = new Map<string, number>();

  for (const agent of agents) {
    const skillPaths = agent.activeSkillIds.flatMap((skillId) => {
      return pathsBySkillId.get(skillId) ?? [];
    });

    for (const path of new Set([...agent.paths, ...skillPaths])) {
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }

  return counts;
}

/** The values that appear more than once, each listed once. */
export function findDuplicates(values: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();

  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
    }

    seen.add(value);
  }

  return [...duplicates];
}

/**
 * Why a path can't be newly attached, as the end of a sentence for the user, or null when it can.
 * `documents` are those of the local copy.
 */
export function findAttachRefusal(path: string, documents: LocalDocument[]): string | null {
  const document = documents.find((candidate) => {
    return candidate.path === path;
  });

  if (!document) {
    return 'it is not in the repository';
  }

  const problem = findDocumentProblem(document);

  if (problem === 'too_large') {
    return 'it is too large';
  }

  if (problem === 'empty') {
    return 'it is empty';
  }

  return Buffer.byteLength(path) > MAX_ATTACHED_PATH_BYTES ? 'its path is too long' : null;
}

export function toProjectAttachments({
  agents,
  skills,
}: WorkspaceAttachments): ProjectAttachments {
  return {
    agents: agents.map((agent) => {
      return { ...toSkillAttachments(agent), active_skill_ids: agent.activeSkillIds };
    }),
    skills: skills.map(toSkillAttachments),
  };
}

function toSkillAttachments({ id, name, paths }: SkillDocumentList) {
  const documents = paths.map((path) => {
    return { path, type: getDocumentType(path) };
  });

  return { id, name, documents };
}

function isTypedFolder(folder: string): folder is 'specs' | 'docs' | 'insights' {
  return folder === 'specs' || folder === 'docs' || folder === 'insights';
}
