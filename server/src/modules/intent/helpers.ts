import { estimateTokens, wrapUntrusted } from '@devdigest/reviewer-core';
import type {
  ChatMessage,
  IntentConfidence,
  IntentMissingReason,
  IntentSource,
  PrIntentRecord,
} from '@devdigest/shared';
import { cleanText, cutAtWord, cutText, describeError } from '../_shared/helpers.js';
import {
  buildReferenceKey,
  parseReferences,
  splitDescription,
} from '../_shared/references/helpers.js';
import {
  INTENT_SYSTEM_PROMPT,
  MAX_DESCRIPTION_CHARS,
  MAX_FILE_LIST_CHARS,
  MAX_HUNK_CODE_CHARS,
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

export { buildReferenceKey, describeError, parseReferences };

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
