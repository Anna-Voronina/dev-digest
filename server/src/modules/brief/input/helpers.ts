/**
 * Turns the facts into the messages of the model call, within the input limit. Every length
 * here is a JavaScript string length, as in `estimateTokens`, so each cut makes the input shorter.
 */
import { estimateTokensFromLength, toJsonSchema, wrapUntrusted } from '@devdigest/reviewer-core';
import type { BriefGap, BriefGapReason, BriefInput, SmartDiffRole } from '@devdigest/shared';
import { splitDescription } from '../../_shared/references/helpers.js';
import {
  BRIEF_SCHEMA_NAME,
  BRIEF_SYSTEM_PROMPT,
  MAX_INPUT_CHARS,
  MAX_PART_CHARS,
  PROVIDER_OVERHEAD_CHARS,
} from '../constants.js';
import {
  BriefAnswer,
  type BriefFacts,
  type BriefFileFact,
  type BriefInputResult,
  type CallerFile,
  type LineRange,
} from '../types.js';

/** Which files lose their ranges, and then their place on the list, first. */
const DROP_RANKS: Record<SmartDiffRole, number> = {
  boilerplate: 0,
  docs: 1,
  tests: 2,
  core: 3,
  wiring: 3,
};

/** What is still sent of each fact. Shortening changes only this. */
interface Draft {
  description: string;
  issue: string;
  callerLines: string[];
  documents: { path: string; text: string }[];
  /** Paths of the files on the list. */
  listedPaths: Set<string>;
  /** Paths of the files whose line ranges are on the list. */
  rangedPaths: Set<string>;
}

/** What the facts had before anything was shortened, to name what is missing. */
interface Originals {
  description: string;
  issue: string;
  documents: { path: string; text: string }[];
}

interface Section {
  name: string;
  text: string;
}

/** Cut to a length, without leaving half an emoji at the end. */
function cutByLength(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  return text.slice(0, Math.max(0, maxLength)).replace(/[\uD800-\uDBFF]$/, '');
}

/** Git allows line breaks in file names, which would let a name fake a line of the input. */
function flattenPath(path: string): string {
  return path.replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
}

/** The caller files that fit whole, in the map's order. */
function takeWholeLines(lines: string[], maxLength: number): string[] {
  let length = -1;
  const firstOver = lines.findIndex((line) => {
    length += line.length + 1;

    return length > maxLength;
  });

  return firstOver < 0 ? lines : lines.slice(0, firstOver);
}

function formatCallerLine({ path, lines }: CallerFile): string {
  return `${flattenPath(path)}: ${lines.join(', ')}`;
}

function formatRanges(ranges: LineRange[]): string {
  const texts = ranges.map(({ start, end }) => {
    return start === end ? `${start}` : `${start}-${end}`;
  });

  return ` lines ${texts.join(', ')}`;
}

function formatFileLine(file: BriefFileFact, hasRanges: boolean): string {
  const ranges = hasRanges && file.ranges.length > 0 ? formatRanges(file.ranges) : '';

  return `${flattenPath(file.path)} (${file.role}, +${file.additions} -${file.deletions})${ranges}`;
}

function formatIntent(intent: NonNullable<BriefFacts['intent']>): string {
  const formatList = (title: string, items: string[]) => {
    return [
      title,
      ...items.map((item) => {
        return `- ${item}`;
      }),
    ];
  };

  return [
    `Summary: ${intent.summary}`,
    ...formatList('In scope:', intent.inScope),
    ...formatList('Out of scope:', intent.outOfScope),
    `Confidence: ${intent.confidence}`,
    `Outdated: ${intent.isOutdated ? 'yes' : 'no'}`,
  ].join('\n');
}

function createGap(
  input: BriefInput,
  reason: BriefGapReason,
  { label = null, included = null, total = null }: Partial<BriefGap> = {},
): BriefGap {
  return { input, reason, label, included, total };
}

/** The gap of a text that was there but isn't sent completely, if any. */
function findCutReason(original: string, sent: string): 'left_out' | 'shortened' | null {
  if (sent.length === original.length) {
    return null;
  }

  return sent ? 'shortened' : 'left_out';
}

function collectFileGaps(facts: BriefFacts, draft: Draft): BriefGap[] {
  const gaps: BriefGap[] = [];
  const total = Math.max(facts.filesCount, facts.files.length);

  if (facts.files.length === 0) {
    gaps.push(createGap('files', 'missing', { included: 0, total }));
  } else if (draft.listedPaths.size < total) {
    gaps.push(createGap('files', 'shortened', { included: draft.listedPaths.size, total }));
  }

  const rangeFiles = facts.files.filter((file) => {
    return file.ranges.length > 0 || file.isDiffMissing;
  });
  const sentCount = rangeFiles.filter((file) => {
    return file.ranges.length > 0 && draft.rangedPaths.has(file.path);
  }).length;
  const hasRemoved = rangeFiles.some((file) => {
    return file.ranges.length > 0 && !draft.rangedPaths.has(file.path);
  });
  const counts = { included: sentCount, total: rangeFiles.length };

  if (hasRemoved) {
    gaps.push(createGap('line_ranges', sentCount === 0 ? 'left_out' : 'shortened', counts));
  } else if (sentCount < rangeFiles.length) {
    gaps.push(createGap('line_ranges', 'incomplete', counts));
  }

  return gaps;
}

function collectDocumentGaps(facts: BriefFacts, originals: Originals, draft: Draft): BriefGap[] {
  if (!facts.documents) {
    return [createGap('document', 'missing')];
  }

  const skipped = facts.documents.skipped.map(({ path, reason }) => {
    return createGap('document', reason, { label: path });
  });
  const sentTexts = new Map(
    draft.documents.map(({ path, text }) => {
      return [path, text];
    }),
  );
  const cut = originals.documents.flatMap(({ path, text }) => {
    const reason = findCutReason(text, sentTexts.get(path) ?? '');

    return reason ? [createGap('document', reason, { label: path })] : [];
  });

  return [...skipped, ...cut];
}

/** One gap per input, and one per document. */
function collectGaps(facts: BriefFacts, originals: Originals, draft: Draft): BriefGap[] {
  const gaps: BriefGap[] = [];

  if (!facts.intent) {
    gaps.push(createGap('intent', 'missing'));
  } else if (facts.intent.isOutdated) {
    gaps.push(createGap('intent', 'outdated'));
  }

  if (!facts.map) {
    gaps.push(createGap('blast', 'missing'));
  } else if (facts.map.isIncomplete) {
    gaps.push(createGap('blast', 'incomplete'));
  }

  const descriptionReason = originals.description
    ? findCutReason(originals.description, draft.description)
    : 'missing';

  if (descriptionReason) {
    gaps.push(createGap('description', descriptionReason));
  }

  if (facts.issue) {
    const issueReason =
      facts.issue.text === null ? 'missing' : findCutReason(originals.issue, draft.issue);

    if (issueReason) {
      gaps.push(createGap('issue', issueReason, { label: facts.issue.label }));
    }
  }

  gaps.push(...collectFileGaps(facts, draft));

  const callerTotal = facts.map?.callers.length ?? 0;
  const callerCount = draft.callerLines.length;

  if (callerCount < callerTotal) {
    const reason = callerCount === 0 ? 'left_out' : 'shortened';
    gaps.push(createGap('callers', reason, { included: callerCount, total: callerTotal }));
  }

  return [...gaps, ...collectDocumentGaps(facts, originals, draft)];
}

const GAP_NAMES: Record<BriefInput, string> = {
  intent: "The PR's intent",
  blast: 'The Blast Radius map',
  description: "The PR's description",
  issue: 'The linked issue',
  files: 'Changed files',
  line_ranges: 'Files with line ranges',
  callers: 'Caller files',
  document: 'Project documents',
};

const GAP_REASONS: Record<BriefGapReason, string> = {
  missing: 'not available',
  incomplete: 'incomplete',
  outdated: 'outdated, made from an older version of the PR',
  shortened: 'shortened',
  left_out: 'left out',
  too_large: 'not sent, too large',
  empty: 'not sent, empty',
};

/** Our own words and numbers only: documents are counted, their paths are never listed here. */
function describeGaps(gaps: BriefGap[]): string[] {
  const documentCounts = new Map<BriefGapReason, number>();
  const lines: string[] = [];

  for (const { input, reason, label, included, total } of gaps) {
    if (input === 'document' && label !== null) {
      documentCounts.set(reason, (documentCounts.get(reason) ?? 0) + 1);
      continue;
    }

    const counts = total === null ? '' : `, ${included} of ${total}`;
    lines.push(`- ${GAP_NAMES[input]}: ${GAP_REASONS[reason]}${counts}`);
  }

  for (const [reason, count] of documentCounts) {
    lines.push(`- ${GAP_NAMES.document}, ${GAP_REASONS[reason]}: ${count}`);
  }

  return lines;
}

function createSection(name: string, heading: string, label: string, content: string): Section {
  return { name, text: `## ${heading}\n${wrapUntrusted(label, content)}` };
}

/** The sections of the user message, one per fact that is sent. */
function buildSections(facts: BriefFacts, draft: Draft): Section[] {
  const sections: Section[] = [createSection('title', 'PR title', 'pr-title', facts.title)];

  if (draft.description) {
    sections.push(
      createSection('description', 'PR description', 'pr-description', draft.description),
    );
  }

  if (facts.intent) {
    sections.push(createSection('intent', 'PR intent', 'pr-intent', formatIntent(facts.intent)));
  }

  if (facts.map) {
    sections.push(
      createSection('map-summary', 'Blast Radius map', 'blast-summary', facts.map.summary),
    );
  }

  if (draft.callerLines.length > 0) {
    const callers = draft.callerLines.join('\n');
    sections.push(createSection('callers', 'Caller files', 'caller-files', callers));
  }

  const listedFiles = facts.files.filter((file) => {
    return draft.listedPaths.has(file.path);
  });

  if (listedFiles.length > 0) {
    const lines = listedFiles.map((file) => {
      return formatFileLine(file, draft.rangedPaths.has(file.path));
    });
    sections.push(createSection('files', 'Changed files', 'changed-files', lines.join('\n')));
  }

  if (draft.issue) {
    sections.push(createSection('issue', 'Linked issue', 'linked-issue', draft.issue));
  }

  draft.documents.forEach(({ path, text }, index) => {
    const name = `document-${index + 1}`;
    const content = `Document: ${flattenPath(path)}\n${text}`;
    sections.push(createSection(name, 'Project document', name, content));
  });

  return sections;
}

/** The answer format as the provider sends it, plus the words it adds. */
function countFormatLength(): number {
  const { schema, name } = toJsonSchema(BriefAnswer, BRIEF_SCHEMA_NAME);

  return JSON.stringify(schema).length + name.length + PROVIDER_OVERHEAD_CHARS;
}

function renderDraft(facts: BriefFacts, originals: Originals, draft: Draft, formatLength: number) {
  const gaps = collectGaps(facts, originals, draft);
  const sections = buildSections(facts, draft);
  const gapLines = describeGaps(gaps);

  if (gapLines.length > 0) {
    sections.push({
      name: 'missing',
      text: `## Missing or incomplete facts\nDo not guess what is missing.\n${gapLines.join('\n')}`,
    });
  }

  const user = sections
    .map((section) => {
      return section.text;
    })
    .join('\n\n');
  const length = BRIEF_SYSTEM_PROMPT.length + user.length + formatLength;

  return { gaps, sections, user, length, excess: length - MAX_INPUT_CHARS };
}

/**
 * Share a number of characters equally between the documents. What a short one doesn't
 * need goes to the others, and one that gets nothing is dropped.
 */
function shareBetweenDocuments(
  documents: Originals['documents'],
  available: number,
): Originals['documents'] {
  const shortestFirst = [...documents].sort((first, second) => {
    return first.text.length - second.text.length;
  });
  const allowed = new Map<string, number>();
  let room = Math.max(0, available);

  shortestFirst.forEach(({ path, text }, index) => {
    const share = Math.floor(room / (shortestFirst.length - index));
    const length = Math.min(text.length, share);

    allowed.set(path, length);
    room -= length;
  });

  return documents.flatMap(({ path, text }) => {
    const shortened = cutByLength(text, allowed.get(path) ?? 0);

    return shortened ? [{ path, text: shortened }] : [];
  });
}

function orderForDropping(files: BriefFileFact[]): BriefFileFact[] {
  return [...files].sort((first, second) => {
    return (
      DROP_RANKS[first.role] - DROP_RANKS[second.role] ||
      first.additions + first.deletions - (second.additions + second.deletions) ||
      first.path.localeCompare(second.path)
    );
  });
}

/**
 * Shorten the draft until the input fits, one part after the other. A part is left
 * only when nothing of it remains.
 */
function fitDraft(facts: BriefFacts, originals: Originals, draft: Draft, formatLength: number) {
  let rendered = renderDraft(facts, originals, draft, formatLength);
  const update = () => {
    rendered = renderDraft(facts, originals, draft, formatLength);
  };

  let available = originals.documents.reduce((sum, document) => {
    return sum + document.text.length;
  }, 0);

  while (rendered.excess > 0 && draft.documents.length > 0) {
    available -= rendered.excess;
    draft.documents = shareBetweenDocuments(originals.documents, available);
    update();
  }

  for (const part of ['issue', 'description'] as const) {
    while (rendered.excess > 0 && draft[part]) {
      draft[part] = cutByLength(draft[part], draft[part].length - rendered.excess);
      update();
    }
  }

  while (rendered.excess > 0 && draft.callerLines.length > 0) {
    const length = draft.callerLines.join('\n').length;
    draft.callerLines = takeWholeLines(draft.callerLines, length - rendered.excess);
    update();
  }

  const dropOrder = orderForDropping(facts.files);

  for (const paths of [draft.rangedPaths, draft.listedPaths]) {
    for (const file of dropOrder) {
      if (rendered.excess <= 0) {
        break;
      }

      if (paths.delete(file.path)) {
        update();
      }
    }
  }

  return rendered;
}

/** Build the model's messages from the facts, at most as long as the limit. */
export function buildBriefInput(facts: BriefFacts): BriefInputResult {
  const originals: Originals = {
    description: splitDescription(facts.body ?? '').visible.trim(),
    issue: facts.issue?.text ?? '',
    documents: facts.documents?.sent ?? [],
  };
  const paths = facts.files.map((file) => {
    return file.path;
  });
  const callerLines = (facts.map?.callers ?? []).map(formatCallerLine);
  const draft: Draft = {
    description: cutByLength(originals.description, MAX_PART_CHARS),
    issue: cutByLength(originals.issue, MAX_PART_CHARS),
    callerLines: takeWholeLines(callerLines, MAX_PART_CHARS),
    documents: originals.documents,
    listedPaths: new Set(paths),
    rangedPaths: new Set(paths),
  };
  const formatLength = countFormatLength();
  const { gaps, sections, user, length } = fitDraft(facts, originals, draft, formatLength);
  const rangeText = facts.files
    .filter((file) => {
      return draft.rangedPaths.has(file.path) && file.ranges.length > 0;
    })
    .map((file) => {
      return formatRanges(file.ranges);
    })
    .join('');
  const parts = [
    { name: 'system', tokens: estimateTokensFromLength(BRIEF_SYSTEM_PROMPT.length) },
    { name: 'answer-format', tokens: estimateTokensFromLength(formatLength) },
    ...sections.flatMap(({ name, text }) => {
      if (name !== 'files' || !rangeText) {
        return [{ name, tokens: estimateTokensFromLength(text.length) }];
      }

      // The line ranges are a part of their own, although they stand on the files' lines.
      return [
        { name, tokens: estimateTokensFromLength(text.length - rangeText.length) },
        { name: 'line-ranges', tokens: estimateTokensFromLength(rangeText.length) },
      ];
    }),
  ];

  return {
    messages: [
      { role: 'system', content: BRIEF_SYSTEM_PROMPT },
      { role: 'user', content: user },
    ],
    parts,
    totalTokens: estimateTokensFromLength(length),
    gaps,
  };
}
