import { estimateTokens, wrapUntrusted } from '@devdigest/reviewer-core';
import type {
  ChatMessage,
  IntentConfidence,
  IntentMissingReason,
  IntentSource,
  PrIntentRecord,
} from '@devdigest/shared';
import { AppError } from '../../platform/errors.js';
import {
  INTENT_SYSTEM_PROMPT,
  MAX_DESCRIPTION_CHARS,
  MAX_FILE_LIST_CHARS,
  MAX_HUNK_CODE_CHARS,
  MAX_LABEL_CHARS,
  MAX_LISTED_REFERENCES,
  MAX_READ_REFERENCES,
  MAX_SCOPE_ITEM_CHARS,
  MAX_SCOPE_ITEMS,
  MAX_SOURCE_CHARS,
  MAX_SUMMARY_CHARS,
} from './constants.js';
import type {
  IntentAnswer,
  IntentFile,
  IntentPr,
  ParsedReference,
  SavedIntent,
  SourceRead,
} from './types.js';

// ---------- Text ----------

/** Cut by whole characters: half an emoji can't be saved. */
function cutText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }

  return Array.from(text.slice(0, maxChars * 2))
    .slice(0, maxChars)
    .join('');
}

/**
 * Split a description into what a reader sees (without HTML comments) and its
 * prose (also without fenced code blocks). Walks the lines once.
 */
function splitDescription(body: string): { visible: string; prose: string } {
  const visible: string[] = [];
  const prose: string[] = [];
  let fence: string | null = null;
  let isInComment = false;

  for (const line of body.split('\n')) {
    if (fence) {
      const trimmed = line.trim();

      if (trimmed.startsWith(fence) && trimmed === fence.charAt(0).repeat(trimmed.length)) {
        fence = null;
      }

      visible.push(line);
      continue;
    }

    let outside = '';
    let position = 0;

    while (position < line.length) {
      if (isInComment) {
        const end = line.indexOf('-->', position);

        if (end < 0) {
          break;
        }

        position = end + 3;
        isInComment = false;
        continue;
      }

      const start = line.indexOf('<!--', position);

      // A marker quoted as inline code is text, not the start of a comment.
      if (start < 0 || line.charAt(start - 1) === '`') {
        const next = start < 0 ? line.length : start + 4;
        outside += line.slice(position, next);
        position = next;
        continue;
      }

      outside += line.slice(position, start);
      position = start + 4;
      isInComment = true;
    }

    visible.push(outside);

    const opening = /^\s*(`{3,}|~{3,})/.exec(outside);
    const isFence =
      opening && !(opening[1]!.startsWith('`') && outside.slice(opening[0].length).includes('`'));

    if (isFence) {
      fence = opening[1]!;
      continue;
    }

    prose.push(outside);
  }

  return { visible: visible.join('\n'), prose: prose.join('\n') };
}

// ---------- References ----------

const TEXT_EXTENSIONS = ['.md', '.mdx', '.markdown', '.txt', '.rst', '.adoc'];
const IMAGE_EXTENSIONS = [
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.avif', '.bmp', '.ico', '.heic',
  '.mp4', '.mov', '.webm',
];
const GITHUB_HOSTS = ['github.com', 'www.github.com'];
const MAX_TOKEN_CHARS = 2_000;

/** Words after which a `#12` or a ticket ID means the PR finishes it. */
const CLOSING_WORDS = new Set([
  'close', 'closes', 'closed', 'closing',
  'fix', 'fixes', 'fixed', 'fixing',
  'resolve', 'resolves', 'resolved', 'resolving',
]);
/** Words after which an ID such as ENG-12 is read as a ticket. */
const TICKET_WORDS = new Set([
  ...CLOSING_WORDS,
  'complete', 'completes', 'completed', 'completing',
  'implement', 'implements', 'implemented', 'implementing',
  'ref', 'refs', 'references',
]);
const TICKET_PHRASES = new Set(['part of', 'contributes to', 'relates to', 'related to']);
/** Look like ticket IDs, but are standards: UTF-8, SHA-256, ISO-8601. */
const NOT_TICKET_PREFIXES = new Set(['UTF', 'SHA', 'ISO', 'RFC', 'CVE', 'GH']);

const TICKET_ID = /^[A-Z][A-Z0-9]{0,9}-[1-9]\d{0,6}$/;
const TITLE_TICKET =
  /^\s*(?:\[([A-Z][A-Z0-9]{0,9}-[1-9]\d{0,6})\]|([A-Z][A-Z0-9]{0,9}-[1-9]\d{0,6}):)/;

interface Mention extends ParsedReference {
  isClosing: boolean;
}

interface Token {
  value: string;
  /** Part of a markdown link's text, whose target follows. */
  isLinkText: boolean;
  isLinkTarget: boolean;
}

/** Where a word of the description stands. */
type Placement = 'text' | 'link_text' | 'link_target';

/**
 * The issues, documents, tickets and links a PR points at: those with a closing
 * word first, then in the order of the text. Nothing here is fetched.
 */
export function parseReferences(pr: IntentPr): ParsedReference[] {
  const mentions: Mention[] = [];
  const titleTicket = TITLE_TICKET.exec(pr.title);
  const titleTicketId = titleTicket?.[1] ?? titleTicket?.[2];

  if (titleTicketId && isTicketId(titleTicketId)) {
    mentions.push(createTicket(titleTicketId, false));
  }

  let previousWords: string[] = [];
  let wordsBeforeLink: string[] | null = null;

  const { tokens, linkTargets } = tokenizeDescription(pr.body ?? '');

  for (const token of tokens) {
    if (token.isLinkText) {
      wordsBeforeLink ??= previousWords;
    } else if (token.isLinkTarget && wordsBeforeLink) {
      // The words before "[text](target)" describe the target too.
      previousWords = wordsBeforeLink;
      wordsBeforeLink = null;
    } else {
      wordsBeforeLink = null;
    }

    const value = trimPunctuation(token.value);

    if (!value) {
      continue;
    }

    let placement: Placement = token.isLinkText ? 'link_text' : 'text';

    if (token.isLinkTarget && linkTargets.has(value)) {
      placement = 'link_target';
    }

    const mention = classifyToken(value, previousWords, pr, placement);

    if (mention) {
      mentions.push(mention);
    }

    previousWords = [...previousWords.slice(-1), normalizeWord(value)];
  }

  return limitReferences(removeDuplicates(mentions));
}

/** The description's words, and the targets of its markdown links. */
function tokenizeDescription(body: string): { tokens: Token[]; linkTargets: Set<string> } {
  const text = splitDescription(body)
    .prose.replace(/!\[[^[\]]{0,500}\]\([^()]{0,2000}\)/g, ' ')
    .replace(/<img\b[^<>]{0,2000}>/gi, ' ')
    .replace(/\]\(#[^()\s]{0,500}\)/g, '] ');
  const segments = text.split('](');
  const tokens: Token[] = [];

  const addTokens = (part: string, isLinkText: boolean, isAfterLink: boolean) => {
    const values = part.split(/\]\[|[\s<>"|,;]+/).filter(Boolean);
    values.forEach((value, index) => {
      tokens.push({ value, isLinkText, isLinkTarget: isAfterLink && index === 0 });
    });
  };

  segments.forEach((segment, index) => {
    const isAfterLink = index > 0;
    const bracket = index < segments.length - 1 ? segment.lastIndexOf('[') : -1;

    if (bracket < 0) {
      addTokens(segment, false, isAfterLink);

      return;
    }

    addTokens(segment.slice(0, bracket), false, isAfterLink);
    addTokens(segment.slice(bracket + 1), true, false);
  });

  return { tokens, linkTargets: findLinkTargets(text) };
}

/**
 * What the markdown links point at. Inline code is left out: `handlers[name](value)`
 * quoted as code isn't a link. Every repeat is bounded, so the time stays linear.
 */
function findLinkTargets(text: string): Set<string> {
  const links = text
    .replace(/`[^`\n]{0,1000}`/g, ' ')
    .matchAll(
      /\]\(\s{0,20}<?((?:[^()\s<>]|\([^()\s<>]{0,200}\)){1,2000})>?(?:\s{1,20}(?:"[^"\n]{0,500}"|'[^'\n]{0,500}'))?\s{0,20}\)/g,
    );

  return new Set(
    Array.from(links, (link) => {
      return trimPunctuation(link[1]!);
    }),
  );
}

/** Strip the brackets, quotes and sentence punctuation around a word. Linear in its length. */
function trimPunctuation(value: string): string {
  const leading = new Set(['(', '[', '{', "'", '*', '~', '`']);
  const trailing = new Set([']', '}', "'", '.', ',', ';', ':', '!', '?', '*', '~', '`']);
  let openParentheses = 0;

  for (const character of value) {
    openParentheses += character === '(' ? 1 : character === ')' ? -1 : 0;
  }

  let start = 0;
  let end = value.length;

  while (start < end) {
    const first = value.charAt(start);
    const last = value.charAt(end - 1);

    if (leading.has(first)) {
      openParentheses -= first === '(' ? 1 : 0;
      start += 1;
    } else if (trailing.has(last)) {
      end -= 1;
    } else if (last === ')' && openParentheses < 0) {
      // A closing parenthesis stays when it belongs to the word, as in a route group's path.
      openParentheses += 1;
      end -= 1;
    } else if (first === '_' && last === '_') {
      // Emphasis; a single underscore belongs to the name, as in "_partials/a.md".
      start += 1;
      end -= 1;
    } else {
      break;
    }
  }

  return value.slice(start, end);
}

function normalizeWord(value: string): string {
  return value.toLowerCase().replace(/^_+/, '');
}

function isAfterWord(previousWords: string[], words: Set<string>): boolean {
  return words.has(previousWords.at(-1) ?? '');
}

function classifyToken(
  value: string,
  previousWords: string[],
  pr: IntentPr,
  placement: Placement,
): Mention | null {
  if (value.length > MAX_TOKEN_CHARS) {
    return null;
  }

  const isClosing = isAfterWord(previousWords, CLOSING_WORDS);

  if (/^https?:\/\//i.test(value)) {
    return classifyUrl(value, pr, isClosing);
  }

  const shortIssue = /^(?:#|GH-)([1-9]\d{0,9})$/i.exec(value);

  if (shortIssue) {
    const isColor = /(?:colou?r|background)$/.test(previousWords.at(-1) ?? '');

    return isColor && value.startsWith('#')
      ? null
      : createIssue(pr, pr.repo.owner, pr.repo.name, shortIssue[1]!, isClosing);
  }

  const longIssue = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9_.-]{1,100})#([1-9]\d{0,9})$/.exec(value);

  if (longIssue) {
    return createIssue(pr, longIssue[1]!, longIssue[2]!, longIssue[3]!, isClosing);
  }

  if (isTicketId(value)) {
    const isTicket =
      isAfterWord(previousWords, TICKET_WORDS) || TICKET_PHRASES.has(previousWords.join(' '));

    return isTicket ? createTicket(value, isClosing) : null;
  }

  // A link's text that looks like a file name is only its caption; the target says which file.
  if (placement === 'link_text') {
    return null;
  }

  // "www.example.com", or a link target with a user name before the host. No scheme, so it is
  // never read, and the label gets the host and path only.
  const hasUserName = placement === 'link_target' && /^[^/@?#]+@[^/]*\//.test(value);

  if (hasUserName || /^(?:www\.|[^/@]*@www\.[^/]*\/)[^./]/i.test(value)) {
    return classifyWebAddress(value, isClosing);
  }

  return classifyPath(value, placement === 'link_target', isClosing);
}

/** The address without its fragment and query. */
function stripQuery(value: string): string {
  return value.split('#')[0]!.split('?')[0]!;
}

function isImageOrAttachment(path: string): boolean {
  const lowerPath = path.toLowerCase();

  return (
    lowerPath.includes('user-attachments/') || hasExtension(lowerPath, IMAGE_EXTENSIONS)
  );
}

/** A link's host and path: no user name, query or fragment. */
function formatUrlLabel(url: URL): string {
  return `${url.host}${url.pathname.replace(/\/$/, '')}`;
}

function classifyWebAddress(value: string, isClosing: boolean): Mention | null {
  let url: URL;

  try {
    url = new URL(`http://${stripQuery(value)}`);
  } catch {
    return null;
  }

  return isImageOrAttachment(url.pathname)
    ? null
    : createUnsupported(formatUrlLabel(url), isClosing);
}

function classifyUrl(value: string, pr: IntentPr, isClosing: boolean): Mention | null {
  const raw = stripQuery(value);
  let url: URL;

  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (isImageOrAttachment(url.pathname)) {
    return null;
  }

  const link = createUnsupported(formatUrlLabel(url), isClosing);

  if (url.hostname === 'linear.app') {
    const segments = url.pathname.split('/');
    const marker = segments.indexOf('issue');
    const ticketId = marker < 0 ? '' : (segments[marker + 1] ?? '').toUpperCase();

    return TICKET_ID.test(ticketId) ? createTicket(ticketId, isClosing) : link;
  }

  if (!GITHUB_HOSTS.includes(url.hostname) || raw.includes('\\')) {
    return link;
  }

  // Split the text as written: `URL` would silently resolve `..` segments.
  const pathStart = raw.indexOf('/', raw.indexOf('//') + 2);
  const segments = pathStart < 0 ? [] : raw.slice(pathStart + 1).split('/').filter(Boolean);
  const decoded = segments.map(decodeSegment);

  if (decoded.includes(null)) {
    return link;
  }

  const [owner, name, kind, ...rest] = decoded as string[];

  if (!owner || !name) {
    return link;
  }

  if ((kind === 'issues' || kind === 'pull') && /^[1-9]\d{0,9}$/.test(rest[0] ?? '')) {
    return createIssue(pr, owner, name, rest[0]!, isClosing);
  }

  if (kind !== 'blob' || rest.length < 2) {
    return link;
  }

  if (!isSameRepo(pr, owner, name)) {
    const label = `${owner}/${name}/${rest.slice(1).join('/')}`;

    return createMention('document', label, label, 'other_repo', isClosing);
  }

  const filePath = removeRef(rest, pr).join('/');

  return isTextFile(filePath)
    ? createMention('document', filePath, filePath, null, isClosing)
    : link;
}

/**
 * A relative link or a mentioned path to a text file of the repository. A link to
 * anything else is listed as unsupported; a mere mention of it is ignored.
 */
function classifyPath(value: string, isLinked: boolean, isClosing: boolean): Mention | null {
  const raw = stripQuery(value);

  // An anchor alone, "mailto:" and other schemes, patterns and "//host" addresses.
  if (!raw || raw.includes(':') || raw.includes('*') || raw.startsWith('//')) {
    return null;
  }

  if (!isTextFile(raw)) {
    // An email address written without "mailto:" isn't a file.
    const isEmail = raw.includes('@') && !raw.includes('/');

    return isLinked && !isEmail && !isImageOrAttachment(raw)
      ? createUnsupported(raw, isClosing)
      : null;
  }

  const segments = raw.split('/').filter((segment, index) => {
    // A leading "/" or "./" means the repository root.
    return !(index === 0 && (segment === '' || segment === '.'));
  });
  const decoded = segments.map(decodeSegment);

  if (raw.includes('\\') || decoded.includes(null) || decoded.includes('')) {
    return createUnsupported(raw, isClosing);
  }

  const filePath = decoded.join('/');

  return createMention('document', filePath, filePath, null, isClosing);
}

/** Null when the segment could lead to another path: `..`, an encoded slash and the like. */
function decodeSegment(segment: string): string | null {
  let decoded: string;

  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return null;
  }

  const isUnsafe =
    decoded === '.' ||
    decoded === '..' ||
    /[/\\]|%2f|%5c/i.test(decoded) ||
    /[\p{Cc}\p{Cf}\p{Cs}]/u.test(decoded);

  return isUnsafe ? null : decoded;
}

/** Drop the branch or commit from the start of a `/blob/` path. */
function removeRef(segments: string[], pr: IntentPr): string[] {
  for (const branch of [pr.branch, pr.base, pr.repo.defaultBranch]) {
    const parts = branch.split('/');
    const isPrefix = parts.every((part, index) => {
      return segments[index] === part;
    });

    if (isPrefix && segments.length > parts.length) {
      return segments.slice(parts.length);
    }
  }

  return segments.slice(1);
}

function hasExtension(path: string, extensions: string[]): boolean {
  const fileName = path.slice(path.lastIndexOf('/') + 1).toLowerCase();

  return extensions.some((extension) => {
    return fileName.length > extension.length && fileName.endsWith(extension);
  });
}

function isTextFile(path: string): boolean {
  return hasExtension(path, TEXT_EXTENSIONS);
}

function isSameRepo(pr: IntentPr, owner: string, name: string): boolean {
  return (
    owner.toLowerCase() === pr.repo.owner.toLowerCase() &&
    name.toLowerCase() === pr.repo.name.toLowerCase()
  );
}

function isTicketId(value: string): boolean {
  return TICKET_ID.test(value) && !NOT_TICKET_PREFIXES.has(value.split('-')[0]!);
}

function createMention(
  kind: ParsedReference['kind'],
  label: string,
  target: string,
  reason: IntentMissingReason | null,
  isClosing: boolean,
): Mention {
  const safeLabel = cutText(label.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, ''), MAX_LABEL_CHARS);

  return { kind, label: safeLabel, target, reason, isClosing };
}

function createIssue(
  pr: IntentPr,
  owner: string,
  name: string,
  issueNumber: string,
  isClosing: boolean,
): Mention | null {
  if (!isSameRepo(pr, owner, name)) {
    const label = `${owner}/${name}#${issueNumber}`;

    return createMention('issue', label, issueNumber, 'other_repo', isClosing);
  }

  if (Number(issueNumber) === pr.number) {
    return null;
  }

  return createMention('issue', `#${issueNumber}`, issueNumber, null, isClosing);
}

function createTicket(ticketId: string, isClosing: boolean): Mention {
  return createMention('ticket', ticketId, ticketId, null, isClosing);
}

function createUnsupported(label: string, isClosing: boolean): Mention {
  return createMention('link', label, label, 'unsupported', isClosing);
}

/** What identifies a reference, also against a saved source. */
export function buildReferenceKey({ kind, label }: { kind: string; label: string }): string {
  return `${kind}:${label}`;
}

function removeDuplicates(mentions: Mention[]): Mention[] {
  const byKey = new Map<string, Mention>();

  for (const mention of mentions) {
    const key = buildReferenceKey(mention);
    const first = byKey.get(key);

    if (first) {
      first.isClosing ||= mention.isClosing;
    } else {
      byKey.set(key, mention);
    }
  }

  return [...byKey.values()];
}

/** Order closing references first, mark the ones over the read limit and cap the list. */
function limitReferences(mentions: Mention[]): ParsedReference[] {
  const ordered = [
    ...mentions.filter((mention) => {
      return mention.isClosing;
    }),
    ...mentions.filter((mention) => {
      return !mention.isClosing;
    }),
  ];
  let readableCount = 0;
  const references = ordered.map(({ kind, label, target, reason }): ParsedReference => {
    if (reason !== null) {
      return { kind, label, target, reason };
    }

    readableCount += 1;

    return { kind, label, target, reason: readableCount > MAX_READ_REFERENCES ? 'limit' : null };
  });

  // The references to read are never cut from the list.
  let room = MAX_LISTED_REFERENCES - Math.min(readableCount, MAX_READ_REFERENCES);

  return references.filter((reference) => {
    if (reference.reason === null) {
      return true;
    }

    room -= 1;

    return room >= 0;
  });
}

// ---------- Model input ----------

/**
 * The hunk headers of a patch: the line range and the start of the code line git
 * puts after it. No added, removed or context line is returned.
 */
export function extractHunkHeaders(patch: string): string[] {
  return patch.split('\n').flatMap((line) => {
    const range = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(line)?.[0];

    if (!range) {
      return [];
    }

    const code = line.slice(range.length).split('\r')[0]!;

    return [`${range}${cutText(code, MAX_HUNK_CODE_CHARS)}`];
  });
}

/** The changed files with their hunk headers, within the size limit. Names come first. */
function buildFileList(files: IntentFile[]): { text: string; listed: number } {
  let room = MAX_FILE_LIST_CHARS;
  let listed = 0;

  while (listed < files.length && files[listed]!.path.length + 1 <= room) {
    room -= files[listed]!.path.length + 1;
    listed += 1;
  }

  const lines = files.slice(0, listed).flatMap((file) => {
    const headers: string[] = [];

    for (const header of extractHunkHeaders(file.patch ?? '')) {
      if (header.length + 3 > room) {
        break;
      }

      room -= header.length + 3;
      headers.push(`  ${header}`);
    }

    return [file.path, ...headers];
  });

  return { text: lines.join('\n'), listed };
}

const MISSING_REASONS: Record<IntentMissingReason, string> = {
  empty: 'there is none',
  unavailable: 'could not be read',
  not_connected: 'the issue tracker is not connected',
  other_repo: 'belongs to another repository',
  unsupported: 'this kind of link is not read',
  limit: 'over the limit of sources',
};

export interface IntentModelInput {
  messages: ChatMessage[];
  /** Each prompt part with its text, for the log's estimated sizes. */
  parts: { name: string; text: string }[];
  sources: IntentSource[];
  /** Characters read per source, by reference key. */
  sizes: Map<string, number>;
}

/**
 * Build the classifier's messages. Everything that comes from the PR, an issue or
 * a file goes into an untrusted block; `reads` matches `references` by key.
 */
export function buildIntentMessages(
  pr: IntentPr,
  references: ParsedReference[],
  reads: Map<string, SourceRead>,
): IntentModelInput {
  const sources: IntentSource[] = [];
  const sizes = new Map<string, number>();
  const addSource = (
    kind: IntentSource['kind'],
    label: string,
    reason: IntentMissingReason | null,
    isShortened = false,
  ) => {
    const status = reason ? 'missing' : isShortened ? 'shortened' : 'used';
    sources.push({ kind, label, status, reason });
  };
  const sections: { name: string; text: string }[] = [];

  addSource('title', 'title', null);
  sizes.set('title:title', pr.title.length);
  sections.push({ name: 'title', text: `## PR title\n${wrapUntrusted('pr-title', pr.title)}` });

  const description = splitDescription(pr.body ?? '').visible.trim();
  const shortDescription = cutText(description, MAX_DESCRIPTION_CHARS);
  addSource(
    'description',
    'description',
    description ? null : 'empty',
    shortDescription.length < description.length,
  );

  if (description) {
    sizes.set('description:description', shortDescription.length);
    sections.push({
      name: 'description',
      text: `## PR description\n${wrapUntrusted('pr-description', shortDescription)}`,
    });
  }

  const fileList = buildFileList(pr.files);
  const fileTotal = Math.max(pr.filesCount, pr.files.length);
  addSource('files', 'files', null, fileList.listed < fileTotal);
  sizes.set('files:files', fileList.text.length);
  const fileNote =
    fileList.listed < fileTotal ? `\n${fileList.listed} of ${fileTotal} files listed.` : '';
  sections.push({
    name: 'files',
    text: `## Changed files and hunk headers\n${wrapUntrusted('pr-files', fileList.text)}${fileNote}`,
  });

  const sourceBlocks: string[] = [];

  for (const reference of references) {
    const key = buildReferenceKey(reference);
    const read = reads.get(key);

    if (reference.reason !== null || !read || 'reason' in read) {
      const reason =
        reference.reason ?? (read && 'reason' in read ? read.reason : 'unavailable');
      addSource(reference.kind, reference.label, reason);
      continue;
    }

    const text = cutText(read.text, MAX_SOURCE_CHARS);
    addSource(reference.kind, reference.label, null, text.length < read.text.length);
    sizes.set(key, text.length);
    const block = wrapUntrusted(
      `source-${sourceBlocks.length + 1}`,
      `${reference.label}\n\n${text}`,
    );
    sourceBlocks.push(block);
  }

  if (sourceBlocks.length > 0) {
    sections.push({ name: 'sources', text: `## Referenced sources\n${sourceBlocks.join('\n\n')}` });
  }

  const missing = sources.flatMap((source) => {
    return source.reason
      ? [`- ${source.label} (${source.kind}): ${MISSING_REASONS[source.reason]}`]
      : [];
  });

  if (missing.length > 0) {
    sections.push({
      name: 'missing',
      text: `## Missing sources\nDo not guess their content.\n${wrapUntrusted('missing-sources', missing.join('\n'))}`,
    });
  }

  const user = sections
    .map((section) => {
      return section.text;
    })
    .join('\n\n');

  return {
    messages: [
      { role: 'system', content: INTENT_SYSTEM_PROMPT },
      { role: 'user', content: user },
    ],
    parts: [{ name: 'system', text: INTENT_SYSTEM_PROMPT }, ...sections],
    sources,
    sizes,
  };
}

// ---------- Result ----------

/**
 * Cut a text that is too long after a whole word and mark the cut with "…", which
 * counts towards the limit. A very long word is cut in the middle.
 */
function cutAtWord(text: string, maxChars: number): string {
  if (cutText(text, maxChars) === text) {
    return text;
  }

  const short = cutText(text, maxChars - 1);
  const lastSpace = short.lastIndexOf(' ');
  const isInsideWord = text[short.length] !== ' ';
  const end = isInsideWord && lastSpace >= short.length / 2 ? lastSpace : short.length;

  return `${short.slice(0, end).replace(/[\s,;:]+$/, '')}…`;
}

/** Plain one-line text that the database accepts. */
function cleanText(text: string, maxChars: number): string {
  const plain = text
    .replace(/[\p{Cc}\p{Cs}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return cutAtWord(plain, maxChars);
}

function cleanList(items: string[]): string[] {
  return items
    .map((item) => {
      return cleanText(item, MAX_SCOPE_ITEM_CHARS);
    })
    .filter(Boolean)
    .slice(0, MAX_SCOPE_ITEMS);
}

/** A "No" at the start of an item, but not in phrases such as "No longer" or "No one". */
const LEADING_NO = /^no\s+(?!longer\b|one\b)/i;

/**
 * "No new endpoints" under "Out of scope" is a double negative, and models write it
 * although the prompt asks them not to. Other wordings, such as "No longer", stay.
 */
function removeLeadingNo(item: string): string {
  const trimmedItem = item.trim();
  const itemWithoutNo = trimmedItem.replace(LEADING_NO, '');
  const hasLeadingNo = itemWithoutNo !== trimmedItem;

  if (!hasLeadingNo) {
    return trimmedItem;
  }

  const firstLetter = itemWithoutNo.charAt(0).toUpperCase();
  const restOfItem = itemWithoutNo.slice(1);

  return `${firstLetter}${restOfItem}`;
}

export function toIntent(answer: IntentAnswer) {
  return {
    summary: cleanText(answer.summary, MAX_SUMMARY_CHARS),
    in_scope: cleanList(answer.in_scope),
    out_of_scope: cleanList(answer.out_of_scope.map(removeLeadingNo)),
  };
}

const CONFIDENCE_RANK: Record<IntentConfidence, number> = { low: 0, medium: 1, high: 2 };
const REFERENCE_KINDS: IntentSource['kind'][] = ['issue', 'document', 'ticket', 'link'];

/** The model's confidence, limited by what was read. The model can only lower it. */
export function limitConfidence(
  answered: IntentConfidence,
  sources: IntentSource[],
  inScope: string[],
): IntentConfidence {
  const hasDescription = sources.some((source) => {
    return source.kind === 'description' && source.status !== 'missing';
  });
  const hasReference = sources.some((source) => {
    return REFERENCE_KINDS.includes(source.kind) && source.status !== 'missing';
  });
  const hasMissing = sources.some((source) => {
    return source.status === 'missing';
  });
  let limit: IntentConfidence = 'medium';

  if (inScope.length === 0 || (!hasDescription && !hasReference)) {
    limit = 'low';
  } else if (hasDescription && hasReference && !hasMissing) {
    limit = 'high';
  }

  return CONFIDENCE_RANK[answered] < CONFIDENCE_RANK[limit] ? answered : limit;
}

export function toIntentRecord({ inputHash: _inputHash, ...record }: SavedIntent): PrIntentRecord {
  return record;
}

// ---------- Errors ----------

/**
 * An error as it may appear in a log or an answer: our own message, or else only
 * the name and status, because a provider's message can quote a key or the input.
 */
export function describeError(error: unknown): string {
  if (error instanceof AppError) {
    return error.message;
  }

  const name = error instanceof Error ? error.name : 'unknown error';
  const status = (error as { status?: unknown } | null)?.status;

  return typeof status === 'number' ? `${name}, status ${status}` : name;
}
