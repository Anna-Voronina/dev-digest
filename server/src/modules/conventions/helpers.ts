import { CONVENTION_RULE_MAX, type ChatMessage } from '@devdigest/shared';
import { wrapUntrusted } from '@devdigest/reviewer-core';
import {
  CATEGORY_MAX_CHARS,
  COMMIT_SHA_PATTERN,
  CONFIG_FOLDER_DEPTH,
  EVIDENCE_MAX_LINES,
  EVIDENCE_MIN_WORD_CHARS,
  EXTRACTION_SYSTEM_PROMPT,
  FALLBACK_CATEGORY,
  MAX_CANDIDATES,
  MAX_DECIDED_RULES,
} from './constants.js';
import type {
  ConventionIdentity,
  EvidenceMatch,
  ExtractedConvention,
  RepoFile,
  VerifiedConvention,
} from './types.js';

/**
 * Pure rules for the conventions module: which folders to search for configs,
 * the prompt, the evidence check and duplicate removal.
 *
 * File and model text is matched line by line with plain string comparison. The
 * regexes only match single characters or runs of one class, so none can backtrack.
 */

const WORD_CHAR = /[\p{L}\p{N}]/gu;
const NON_WORD_RUN = /[^\p{L}\p{N}]+/gu;

/**
 * Folders to search for config files: the root, then the first levels of each
 * sampled path. Shallow folders come first, so repo-wide configs win the limit.
 */
export function listConfigFolders(samplePaths: string[]): string[] {
  const folders = new Set<string>(['']);

  for (let depth = 1; depth <= CONFIG_FOLDER_DEPTH; depth += 1) {
    for (const path of samplePaths) {
      const folderParts = path.split('/').slice(0, -1);

      if (folderParts.length >= depth) {
        folders.add(folderParts.slice(0, depth).join('/'));
      }
    }
  }

  return [...folders];
}

/** A commit id that is safe to store and put in a link, or null. */
export function toSafeCommitSha(value: string): string | null {
  const commitSha = value.trim();

  return COMMIT_SHA_PATTERN.test(commitSha) ? commitSha.toLowerCase() : null;
}

/**
 * The commit the files were read from: the one seen before and after reading them,
 * or null when either read failed or HEAD moved in between (e.g. a re-analyze).
 */
export function pickStableCommit(before: string | null, after: string | null): string | null {
  return before !== null && before === after ? before : null;
}

/** Cut text to at most `maxChars`, at a line end where possible. */
export function truncateAtLineEnd(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }

  const lastLineEnd = text.lastIndexOf('\n', maxChars);

  return text.slice(0, lastLineEnd > 0 ? lastLineEnd : maxChars);
}

/** The two messages of the single model call. All repo text is wrapped as untrusted data. */
export function buildExtractionMessages(input: {
  configFiles: RepoFile[];
  sourceFiles: RepoFile[];
  decidedRules: string[];
}): ChatMessage[] {
  const sections: string[] = [];

  if (input.configFiles.length > 0) {
    sections.push(`## Config files\n${formatFiles('config', input.configFiles)}`);
  }

  sections.push(`## Source files\n${formatFiles('source', input.sourceFiles)}`);

  if (input.decidedRules.length > 0) {
    const ruleList = input.decidedRules
      .slice(0, MAX_DECIDED_RULES)
      .map((rule) => {
        return `- ${rule}`;
      })
      .join('\n');

    sections.push(
      `## Already decided\nThe user has already accepted or rejected these rules. Don't return them again, also not reworded.\n${wrapUntrusted('decided-rules', ruleList)}`,
    );
  }

  return [
    { role: 'system', content: EXTRACTION_SYSTEM_PROMPT },
    { role: 'user', content: sections.join('\n\n') },
  ];
}

/** The path goes inside the wrapper: a repo can contain any file name, so it is untrusted too. */
function formatFiles(label: string, files: RepoFile[]): string {
  return files
    .map((file, index) => {
      return wrapUntrusted(`${label}-${index + 1}`, `File: ${file.path}\n\n${file.text}`);
    })
    .join('\n\n');
}

/**
 * Find a snippet in a file as consecutive lines, ignoring indentation, trailing
 * spaces and blank lines around it. All of it must match, but only the first
 * lines are returned, as the file has them. Undefined when the snippet isn't
 * there or has too little content to prove anything.
 */
export function findEvidence(fileText: string, snippet: string): EvidenceMatch | undefined {
  const snippetLines = normalizeSnippetLines(snippet);

  if (countWordChars(snippetLines.join('')) < EVIDENCE_MIN_WORD_CHARS) {
    return undefined;
  }

  const fileLines = splitLines(fileText);
  const trimmedFileLines = fileLines.map((line) => {
    return line.trim();
  });
  const lastPossibleStart = fileLines.length - snippetLines.length;

  for (let start = 0; start <= lastPossibleStart; start += 1) {
    const isMatch = snippetLines.every((line, offset) => {
      return trimmedFileLines[start + offset] === line;
    });

    if (isMatch) {
      const end = start + Math.min(snippetLines.length, EVIDENCE_MAX_LINES);

      return { snippet: fileLines.slice(start, end).join('\n'), startLine: start + 1, endLine: end };
    }
  }

  return undefined;
}

/**
 * Check a model candidate against the files it was given. Undefined when the
 * path wasn't one of them, the snippet isn't in that file or the rule is blank.
 */
export function verifyCandidate(
  candidate: ExtractedConvention,
  textByPath: ReadonlyMap<string, string>,
): VerifiedConvention | undefined {
  const evidencePath = candidate.evidence_path.trim();
  const fileText = textByPath.get(evidencePath);

  if (fileText === undefined || getRuleKey(candidate.rule) === '') {
    return undefined;
  }

  const evidence = findEvidence(fileText, candidate.evidence_snippet);

  if (!evidence) {
    return undefined;
  }

  const category = candidate.category.trim().toLowerCase().slice(0, CATEGORY_MAX_CHARS);

  return {
    rule: candidate.rule.trim().slice(0, CONVENTION_RULE_MAX),
    category: category || FALLBACK_CATEGORY,
    evidencePath,
    evidenceSnippet: evidence.snippet,
    evidenceStartLine: evidence.startLine,
    evidenceEndLine: evidence.endLine,
    confidence: candidate.confidence,
  };
}

/**
 * Drop candidates that repeat a decided convention or a more confident
 * candidate: the same rule text, or the same snippet of the same file. The
 * second check catches a decided convention whose rule the user has reworded.
 */
export function removeDuplicates(
  candidates: VerifiedConvention[],
  decided: ConventionIdentity[],
): VerifiedConvention[] {
  const seenKeys = new Set(decided.flatMap(getIdentityKeys));
  const mostConfidentFirst = [...candidates].sort((first, second) => {
    return second.confidence - first.confidence;
  });
  const kept: VerifiedConvention[] = [];

  for (const candidate of mostConfidentFirst) {
    const keys = getIdentityKeys(candidate);
    const isRepeat = keys.some((key) => {
      return seenKeys.has(key);
    });

    if (isRepeat) {
      continue;
    }

    keys.forEach((key) => {
      seenKeys.add(key);
    });
    kept.push(candidate);
  }

  return kept.slice(0, MAX_CANDIDATES);
}

function getIdentityKeys(convention: ConventionIdentity): string[] {
  const snippetKey = normalizeSnippetLines(convention.evidenceSnippet).join('\n');

  return [`rule:${getRuleKey(convention.rule)}`, `evidence:${convention.evidencePath}\n${snippetKey}`];
}

/** A rule reduced to its lowercase words, so case and punctuation don't matter. */
function getRuleKey(rule: string): string {
  return rule.toLowerCase().replace(NON_WORD_RUN, ' ').trim();
}

/** The snippet's lines without indentation and outer blank lines. */
function normalizeSnippetLines(snippet: string): string[] {
  const trimmedLines = splitLines(snippet).map((line) => {
    return line.trim();
  });

  return splitLines(trimmedLines.join('\n').trim());
}

function splitLines(text: string): string[] {
  return text.replaceAll('\r\n', '\n').split('\n');
}

function countWordChars(text: string): number {
  return text.match(WORD_CHAR)?.length ?? 0;
}
