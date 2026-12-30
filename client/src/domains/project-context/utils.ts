import type {
  AgentAttachments,
  AttachedDocument,
  DocumentProblem,
  DocumentType,
  ProjectAttachments,
  ProjectDocument,
  SkillAttachments,
} from "@devdigest/shared";
import { encPath, githubBlobUrl } from "@/lib/github-urls";
import type { CountedDocumentType, IDocumentLinkInput, IRawTextPart, SearchableDocumentType } from "./types";

/** A made-up host, so a relative link can be resolved like a web address. */
const LINK_BASE_ORIGIN = "https://document.invalid";

/** Characters that show nothing: controls, format characters and the other ignorable ones. */
const INVISIBLE_CHARACTER = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;

/** Tabs and line breaks, and the format characters that are drawn (Arabic and similar number signs). */
const SHOWN_CHARACTER = /[\t\n\r\u0600-\u0605\u06DD\u070F\u0890\u0891\u08E2\u{110BD}\u{110CD}]/u;

/** The flags of England, Scotland and Wales, which are a black flag and invisible "tag" characters. */
const TAG_FLAG =
  /(\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F})/u;

/** A letter or mark of a script whose spelling uses the zero-width joiner or non-joiner. */
const JOINING_LETTER =
  /(?=[\p{L}\p{M}])[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Nko}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Mongolian}]/u;

/** Whether an invisible character changes how its neighbors are drawn, so it belongs to the text. */
function checkIsNeededCharacter(character: string, previous: string, next: string): boolean {
  const isAfterEmoji = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]/u.test(previous);

  if (character === "\u200D" && isAfterEmoji && /\p{Extended_Pictographic}/u.test(next)) {
    return true;
  }

  if (character === "\u200C" || character === "\u200D") {
    return JOINING_LETTER.test(previous) && JOINING_LETTER.test(next);
  }

  // Variation selectors: each only after a character that it can change.
  if (character === "\uFE0E" || character === "\uFE0F") {
    return /\p{Emoji}/u.test(previous);
  }

  if (/[\uFE00-\uFE0D]/u.test(character)) {
    return /[\p{Script=Han}\p{Script=Myanmar}\p{Sm}]/u.test(previous);
  }

  if (/[\u{E0100}-\u{E01EF}]/u.test(character)) {
    return /\p{Script=Han}/u.test(previous);
  }

  if (/[\u180B-\u180D\u180F]/u.test(character)) {
    return /(?=\p{L})\p{Script=Mongolian}/u.test(previous);
  }

  return false;
}

function formatCharacterCode(character: string): string {
  return `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
}

/**
 * The text of a document in pieces, with the invisible characters replaced by their codes.
 * A run of them is one piece, and the same character many times in a row is one code with
 * the number, so a long run stays cheap to draw.
 */
export function splitByInvisibleCharacters(text: string): IRawTextPart[] {
  const parts: IRawTextPart[] = [];
  let shownText = "";
  let marks = "";
  let repeatedCode = "";
  let repeatCount = 0;

  const closeRepeat = () => {
    if (repeatCount > 0) {
      marks += repeatCount > 1 ? `[${repeatedCode} × ${repeatCount}]` : `[${repeatedCode}]`;
    }

    repeatCount = 0;
  };
  const addShownText = (value: string) => {
    closeRepeat();

    if (marks) {
      parts.push({ isMark: true, value: marks });
      marks = "";
    }

    shownText += value;
  };
  const addMark = (character: string) => {
    if (shownText) {
      parts.push({ isMark: false, value: shownText });
      shownText = "";
    }

    const code = formatCharacterCode(character);

    if (code !== repeatedCode) {
      closeRepeat();
      repeatedCode = code;
    }

    repeatCount += 1;
  };

  // Splitting by a group puts the flags at the odd positions.
  text.split(TAG_FLAG).forEach((piece, pieceIndex) => {
    if (pieceIndex % 2 === 1) {
      addShownText(piece);
      return;
    }

    const characters = Array.from(piece);

    characters.forEach((character, index) => {
      const isShown =
        !INVISIBLE_CHARACTER.test(character) ||
        SHOWN_CHARACTER.test(character) ||
        checkIsNeededCharacter(character, characters[index - 1] ?? "", characters[index + 1] ?? "");

      if (isShown) {
        addShownText(character);
      } else {
        addMark(character);
      }
    });
  });

  // Closes the run of marks at the end.
  addShownText("");

  if (shownText) {
    parts.push({ isMark: false, value: shownText });
  }

  return parts;
}

/** The documents whose path contains the text, in any letter case. */
export function filterDocuments<TDocument extends SearchableDocumentType>(
  documents: TDocument[],
  searchText: string,
): TDocument[] {
  const normalizedText = searchText.trim().toLowerCase();

  if (!normalizedText) {
    return documents;
  }

  return documents.filter((document) => {
    return document.path.toLowerCase().includes(normalizedText);
  });
}

/** The globs of the search pattern, split like the server does. */
export function splitSearchPattern(searchPattern: string): string[] {
  return searchPattern.split(/\s+/).filter((glob) => glob !== "");
}

/** The parts of a path between which a line may break: after each "/" and "-". */
export function splitPathAtBreaks(path: string): string[] {
  return path.split(/(?<=[/-])/);
}

/** Why a review can't use this path, or null when it can. */
export function getDocumentProblem(path: string, documents: CountedDocumentType[]): DocumentProblem | null {
  const document = documents.find((candidate) => {
    return candidate.path === path;
  });

  return document ? document.problem : "missing";
}

/** The token total of the paths: each one once, without the unusable ones. */
export function countTokens(paths: string[], documents: CountedDocumentType[]): number {
  const countedPaths = new Set(paths);

  return documents.reduce((total, document) => {
    return document.problem === null && countedPaths.has(document.path) ? total + document.tokens : total;
  }, 0);
}

/** What one review of the agent gets: its own documents, then those of its active skills, each once. */
export function listAgentPaths(agent: AgentAttachments, skills: SkillAttachments[]): string[] {
  const skillDocuments = agent.active_skill_ids.flatMap((skillId) => {
    const skill = skills.find((candidate) => {
      return candidate.id === skillId;
    });

    return skill?.documents ?? [];
  });
  const paths = [...agent.documents, ...skillDocuments].map((document) => {
    return document.path;
  });

  return [...new Set(paths)];
}

/**
 * The attachments as they would be after saving the dialog. The two id lists are all agents
 * and skills that then have the document: one that gets it takes it last in its order.
 */
export function applyAttachmentChanges(
  attachments: ProjectAttachments,
  document: AttachedDocument,
  attachedAgentIds: string[],
  attachedSkillIds: string[],
): ProjectAttachments {
  return {
    agents: attachments.agents.map((agent) => {
      return setDocumentAttached(agent, document, attachedAgentIds.includes(agent.id));
    }),
    skills: attachments.skills.map((skill) => {
      return setDocumentAttached(skill, document, attachedSkillIds.includes(skill.id));
    }),
  };
}

/** A copy of the list with one path moved to the place of another. */
export function movePath(paths: string[], path: string, targetPath: string): string[] {
  const fromIndex = paths.indexOf(path);
  const toIndex = paths.indexOf(targetPath);

  if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
    return paths;
  }

  const reordered = [...paths];
  reordered.splice(fromIndex, 1);
  reordered.splice(toIndex, 0, path);

  return reordered;
}

/** True when the two lists differ in paths or order. */
export function hasPathsChanged(draft: string[], saved: string[]): boolean {
  if (draft.length !== saved.length) {
    return true;
  }

  return draft.some((path, index) => {
    return saved[index] !== path;
  });
}

export function getFileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The folder of the path, or an empty string at the root. */
export function getFolder(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf("/"), 0));
}

/**
 * The GitHub address that a link in a document points to. A link with its own scheme or
 * host stays as it is.
 */
export function resolveDocumentLink({ repoFullName, branch, path, href }: IDocumentLinkInput): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) {
    return href;
  }

  let target: URL;

  try {
    target = new URL(href, `${LINK_BASE_ORIGIN}/${encPath(path)}`);
  } catch {
    return href;
  }

  // A backslash can turn what looks like a path into another host.
  if (target.origin !== LINK_BASE_ORIGIN) {
    return href;
  }

  // The resolved path is already encoded.
  const rootUrl = githubBlobUrl(repoFullName, encPath(branch), "");

  return `${rootUrl}${target.pathname.slice(1)}${target.search}${target.hash}`;
}

/** One document of a Context tab. A missing one has no size, so no token count. */
export interface IDocumentRow {
  path: string;
  /** Null for a missing document that was never saved. */
  type: DocumentType | null;
  problem: DocumentProblem | null;
  tokens: number | null;
}

export interface IAttachableDocumentRow extends IDocumentRow {
  isAttached: boolean;
}

/** The row of an attached path, whether or not the repository still has the document. */
function describeAttachedDocument(
  path: string,
  savedType: DocumentType | null,
  documents: ProjectDocument[],
): IDocumentRow {
  const document = documents.find((candidate) => {
    return candidate.path === path;
  });

  return {
    path,
    type: document?.type ?? savedType,
    problem: getDocumentProblem(path, documents),
    tokens: document?.tokens ?? null,
  };
}

/**
 * The rows of a Context tab, each document once: the attached paths in their order, then on
 * an agent's tab the other documents of its active skills, then the rest in the order of the
 * list, which is by path. `saved` and `skillDocuments` give the type of a missing document.
 * `skillDocuments` are those of the active skills, in the order a review takes them.
 */
export function listDocumentRows(
  attachedPaths: string[],
  documents: ProjectDocument[],
  saved: AttachedDocument[],
  skillDocuments: AttachedDocument[] = [],
): IAttachableDocumentRow[] {
  const knownDocuments = [...saved, ...skillDocuments];
  const describeKnownDocument = (path: string) => {
    const knownDocument = knownDocuments.find((candidate) => {
      return candidate.path === path;
    });

    return describeAttachedDocument(path, knownDocument?.type ?? null, documents);
  };
  const attachedSet = new Set(attachedPaths);
  const skillPaths = [...new Set(skillDocuments.map((document) => document.path))].filter((path) => {
    return !attachedSet.has(path);
  });
  const listedSet = new Set([...attachedPaths, ...skillPaths]);

  const attachedRows = attachedPaths.map((path) => {
    return { ...describeKnownDocument(path), isAttached: true };
  });
  const skillRows = skillPaths.map((path) => {
    return { ...describeKnownDocument(path), isAttached: false };
  });
  const otherRows = documents
    .filter((document) => {
      return !listedSet.has(document.path);
    })
    .map(({ path, type, problem, tokens }) => {
      return { path, type, problem, tokens, isAttached: false };
    });

  return [...attachedRows, ...skillRows, ...otherRows];
}

/** A newly attached path goes last; a detached one leaves the list. */
export function toggleAttachedPath(paths: string[], path: string, isAttached: boolean): string[] {
  const otherPaths = paths.filter((candidate) => {
    return candidate !== path;
  });

  return isAttached ? [...otherPaths, path] : otherPaths;
}

/** The agent's active skills that have documents, in the agent's skill order. */
export function listSkillGroups(agent: AgentAttachments, skills: SkillAttachments[]): SkillAttachments[] {
  return agent.active_skill_ids.flatMap((skillId) => {
    const skill = skills.find((candidate) => {
      return candidate.id === skillId;
    });

    return skill && skill.documents.length > 0 ? [skill] : [];
  });
}

/** The agent's active skills that have the document, in the agent's skill order. */
export function listSkillsWithDocument(
  agent: AgentAttachments,
  skills: SkillAttachments[],
  path: string,
): SkillAttachments[] {
  return listSkillGroups(agent, skills).filter((skill) => {
    return skill.documents.some((document) => {
      return document.path === path;
    });
  });
}

/** The token total of one review: the agent's own paths and those of its skill groups. */
export function countReviewTokens(
  ownPaths: string[],
  skillGroups: SkillAttachments[],
  documents: CountedDocumentType[],
): number {
  const skillPaths = skillGroups.flatMap((skill) => {
    return skill.documents.map((document) => {
      return document.path;
    });
  });

  return countTokens([...ownPaths, ...skillPaths], documents);
}

function setDocumentAttached<TAttachments extends SkillAttachments>(
  attachments: TAttachments,
  document: AttachedDocument,
  isAttached: boolean,
): TAttachments {
  const hasDocument = attachments.documents.some((attached) => {
    return attached.path === document.path;
  });

  if (hasDocument === isAttached) {
    return attachments;
  }

  const documents = isAttached
    ? [...attachments.documents, { path: document.path, type: document.type }]
    : attachments.documents.filter((attached) => {
        return attached.path !== document.path;
      });

  return { ...attachments, documents };
}
