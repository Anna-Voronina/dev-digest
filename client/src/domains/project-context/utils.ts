import type {
  AgentAttachments,
  AttachedDocument,
  ChangeAttachmentsInput,
  DocumentProblem,
  DocumentType,
  ProjectAttachments,
  ProjectDocument,
  SkillAttachments,
} from "@devdigest/shared";
import { encPath, githubBlobUrl } from "@/lib/github-urls";
import type {
  CountedDocumentType,
  IAttachableDocumentRow,
  IAttachTargetRow,
  IDocumentLinkInput,
  IDocumentRow,
  IRawTextPart,
  ITokenChange,
  SearchableDocumentType,
} from "./types";

/** The server's collator, with its fixed locale. */
const PATH_COLLATOR = new Intl.Collator("en", { sensitivity: "accent" });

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

/** A mark that takes the script of its letter, such as an Arabic vowel sign. Invisible ones don't count. */
const INHERITED_MARK = /(?!\p{Default_Ignorable_Code_Point})(?=\p{M})\p{Script=Inherited}/u;

/**
 * Whether a letter of a joining script ends at this place. The marks that take their script
 * from it are passed over, so they can't answer for a letter of another script.
 */
function checkEndsWithJoiningLetter(characters: string[], endIndex: number): boolean {
  let letterIndex = endIndex;

  while (INHERITED_MARK.test(characters[letterIndex] ?? "")) {
    letterIndex -= 1;
  }

  return JOINING_LETTER.test(characters[letterIndex] ?? "");
}

/**
 * Whether a real emoji ends at this place: a pictograph, or one that takes a skin tone with
 * that tone. Digits, "#" and "*" aren't pictographs.
 */
function checkEndsWithEmoji(characters: string[], endIndex: number): boolean {
  const character = characters[endIndex] ?? "";

  if (/\p{Emoji_Modifier}/u.test(character)) {
    return /\p{Emoji_Modifier_Base}/u.test(characters[endIndex - 1] ?? "");
  }

  return /\p{Extended_Pictographic}/u.test(character);
}

/** Whether an invisible character changes how its neighbors are drawn, so it belongs to the text. */
function checkIsNeededCharacter(characters: string[], index: number): boolean {
  const character = characters[index]!;
  const previous = characters[index - 1] ?? "";
  const next = characters[index + 1] ?? "";

  // Between the emoji of one sequence, the first of which can have a presentation selector.
  if (character === "\u200D" && /\p{Extended_Pictographic}/u.test(next)) {
    const emojiEndIndex = previous === "\uFE0F" ? index - 2 : index - 1;

    if (checkEndsWithEmoji(characters, emojiEndIndex)) {
      return true;
    }
  }

  if (character === "\u200C" || character === "\u200D") {
    return checkEndsWithJoiningLetter(characters, index - 1) && JOINING_LETTER.test(next);
  }

  // The other variation selectors change nothing about an emoji, so they always get a mark.
  if (character === "\uFE0E" || character === "\uFE0F") {
    const isInKeycap = character === "\uFE0F" && /^[0-9#*]$/.test(previous) && next === "\u20E3";

    return isInKeycap || checkEndsWithEmoji(characters, index - 1);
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
        checkIsNeededCharacter(characters, index);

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

/** The row of an attached path, whether or not the repository still has the `document`. */
function describeAttachedDocument(
  path: string,
  savedType: DocumentType | null,
  document: ProjectDocument | undefined,
): IDocumentRow {
  return {
    path,
    type: document?.type ?? savedType,
    problem: getDocumentProblem(path, document ? [document] : []),
    tokens: document?.tokens ?? null,
  };
}

/** The order of the list of documents, as the server sorts it: alphabetical, ignoring case. */
function comparePaths(first: string, second: string): number {
  const order = PATH_COLLATOR.compare(first, second);

  if (order !== 0 || first === second) {
    return order;
  }

  return first < second ? -1 : 1;
}

/** Puts rows that the list of documents doesn't have at their places by path. */
function insertByPath(rows: IAttachableDocumentRow[], missingRows: IAttachableDocumentRow[]): IAttachableDocumentRow[] {
  const merged = [...rows];

  missingRows.forEach((missingRow) => {
    const nextIndex = merged.findIndex((row) => {
      return comparePaths(row.path, missingRow.path) > 0;
    });

    merged.splice(nextIndex === -1 ? merged.length : nextIndex, 0, missingRow);
  });

  return merged;
}

/**
 * The rows of a Context tab, each document once: the attached paths in their order, then on
 * an agent's tab the other documents of its active skills, then the rest by path. A saved
 * document keeps a row until the save, also when it is unchecked and missing. `saved` and
 * `skillDocuments` give the type of a missing document. `skillDocuments` are those of the
 * active skills, in the order a review takes them.
 */
export function listDocumentRows(
  attachedPaths: string[],
  documents: ProjectDocument[],
  saved: AttachedDocument[],
  skillDocuments: AttachedDocument[] = [],
): IAttachableDocumentRow[] {
  // A map keeps the last entry of a path, so the list is reversed: `saved` wins.
  const knownTypes = new Map(
    [...saved, ...skillDocuments].reverse().map((document) => [document.path, document.type]),
  );
  const documentsByPath = new Map(documents.map((document) => [document.path, document]));
  const savedSet = new Set(saved.map((document) => document.path));
  const describeRow = (path: string, isAttached: boolean) => {
    const row = describeAttachedDocument(path, knownTypes.get(path) ?? null, documentsByPath.get(path));

    return { ...row, isAttached, isSaved: savedSet.has(path) };
  };
  const attachedSet = new Set(attachedPaths);
  const skillPaths = [...new Set(skillDocuments.map((document) => document.path))].filter((path) => {
    return !attachedSet.has(path);
  });
  const listedSet = new Set([...attachedPaths, ...skillPaths]);

  const attachedRows = attachedPaths.map((path) => {
    return describeRow(path, true);
  });
  const skillRows = skillPaths.map((path) => {
    return describeRow(path, false);
  });
  const otherRows = documents
    .filter((document) => {
      return !listedSet.has(document.path);
    })
    .map(({ path }) => {
      return describeRow(path, false);
    });
  const uncheckedMissingRows = [...savedSet]
    .filter((path) => {
      return !listedSet.has(path) && !documentsByPath.has(path);
    })
    .map((path) => {
      return describeRow(path, false);
    });

  return [...attachedRows, ...skillRows, ...insertByPath(otherRows, uncheckedMissingRows)];
}

/** An unusable document can't be newly attached, only detached. One that is held can be. */
export function checkIsAttachLocked(problem: DocumentProblem | null, isHeld: boolean): boolean {
  return problem !== null && !isHeld;
}

/** Whether the row's document is attached, or an active skill sends it to a review. */
export function checkIsAttachedOrSent(
  { isAttached, problem }: IAttachableDocumentRow,
  hasSkill: boolean,
): boolean {
  return isAttached || (hasSkill && problem === null);
}

/** The draft to keep after a change. A list that equals the saved one is no draft. */
export function resolveDraft(paths: string[], savedPaths: string[]): string[] | null {
  return hasPathsChanged(paths, savedPaths) ? paths : null;
}

/** The token total of every document found, also of those that are too large to attach. */
export function sumDocumentTokens(documents: Pick<ProjectDocument, "tokens">[]): number {
  return documents.reduce((total, document) => total + document.tokens, 0);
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

/** One agent or skill of the dialog. `choice` is what the user changed, if anything. */
export function describeAttachTarget(
  target: SkillAttachments,
  document: Pick<ProjectDocument, "path" | "problem">,
  choice: boolean | undefined,
): IAttachTargetRow {
  const isSaved = target.documents.some((attached) => {
    return attached.path === document.path;
  });
  const isLocked = checkIsAttachLocked(document.problem, isSaved);
  const isChecked = !isLocked && (choice ?? isSaved);

  return { id: target.id, name: target.name, isSaved, isChecked, isLocked };
}

export function listTargetIds(rows: IAttachTargetRow[], isListed: (row: IAttachTargetRow) => boolean): string[] {
  return rows.filter(isListed).map((row) => {
    return row.id;
  });
}

/** What saving the dialog attaches and detaches: only what differs from the saved state. */
export function listAttachmentChanges(
  agentRows: IAttachTargetRow[],
  skillRows: IAttachTargetRow[],
): Pick<ChangeAttachmentsInput, "attach" | "detach"> {
  const checkIsNew = (row: IAttachTargetRow) => row.isChecked && !row.isSaved;
  const checkIsRemoved = (row: IAttachTargetRow) => !row.isChecked && row.isSaved;

  return {
    attach: { agent_ids: listTargetIds(agentRows, checkIsNew), skill_ids: listTargetIds(skillRows, checkIsNew) },
    detach: {
      agent_ids: listTargetIds(agentRows, checkIsRemoved),
      skill_ids: listTargetIds(skillRows, checkIsRemoved),
    },
  };
}

export function hasAttachmentChanges({ attach, detach }: Pick<ChangeAttachmentsInput, "attach" | "detach">): boolean {
  return [attach, detach].some((targets) => {
    return targets.agent_ids.length > 0 || targets.skill_ids.length > 0;
  });
}

interface IAgentChangeInput {
  row: IAttachTargetRow;
  path: string;
  documents: CountedDocumentType[];
  /** The agent and all skills, as saved and as they would be after saving the dialog. */
  agent: AgentAttachments;
  skills: SkillAttachments[];
  agentAfter: AgentAttachments;
  skillsAfter: SkillAttachments[];
}

/** The agent's total, when its row shows it, and the skills that give an unchecked agent the document. */
export function describeAgentChange({
  row,
  path,
  documents,
  agent,
  skills,
  agentAfter,
  skillsAfter,
}: IAgentChangeInput): { change: ITokenChange | null; skillNames: string[] } {
  const before = countTokens(listAgentPaths(agent, skills), documents);
  const after = countTokens(listAgentPaths(agentAfter, skillsAfter), documents);
  const skillNames = row.isChecked
    ? []
    : listSkillsWithDocument(agentAfter, skillsAfter, path).map((skill) => skill.name);
  // A saved agent that isn't checked was just unchecked.
  const isShown = row.isChecked || row.isSaved || before !== after || skillNames.length > 0;

  return { change: isShown ? { before, after } : null, skillNames };
}

/** The total of the skill's own documents, when the skill has a part in the change. */
export function describeSkillChange(
  row: IAttachTargetRow,
  skill: SkillAttachments,
  skillAfter: SkillAttachments,
  documents: CountedDocumentType[],
): ITokenChange | null {
  if (!row.isChecked && !row.isSaved) {
    return null;
  }

  const countSkillTokens = (source: SkillAttachments) => {
    return countTokens(
      source.documents.map((attached) => attached.path),
      documents,
    );
  };

  return { before: countSkillTokens(skill), after: countSkillTokens(skillAfter) };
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
