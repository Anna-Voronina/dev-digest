import type { BlastRadiusResponse } from '@devdigest/shared';
import type { BriefMap, CallerFile, LineRange } from './types.js';

/** The same header the client's diff viewer reads. */
const HUNK_HEADER = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Added and deleted lines with no unchanged line between them. */
interface Change {
  /** The number of the line that came next in the new version when the change began. */
  position: number;
  addedLines: number[];
}

interface Hunk {
  /** Lines the new version still has. */
  lines: Set<number>;
  changes: Change[];
}

/**
 * The lines that show a change: its added ones, or for a change that only deletes,
 * the closest line that is still there.
 */
function findShownLines({ position, addedLines }: Change, lines: Set<number>): number[] {
  if (addedLines.length > 0) {
    return addedLines;
  }

  const closest = [position, position - 1].find((line) => {
    return lines.has(line);
  });

  return closest === undefined ? [] : [closest];
}

/** One range per hunk, from its first to its last changed line. */
function findChangedRange({ lines, changes }: Hunk): LineRange | null {
  const changedLines = changes.flatMap((change) => {
    return findShownLines(change, lines);
  });

  if (changedLines.length === 0) {
    return null;
  }

  // The changes, and the lines of each, are in ascending order.
  return { start: changedLines[0]!, end: changedLines[changedLines.length - 1]! };
}

/**
 * The line numbers of a patch in the new version. `newLines` are the lines that the diff
 * viewer shows with a new number: keep it in step with `parsePatch` in the client.
 */
export function readPatchLines(patch: string | null): {
  newLines: number[];
  changedRanges: LineRange[];
} {
  const newLines: number[] = [];
  const hunks: Hunk[] = [];
  let newNumber = 0;
  let hunk: Hunk = { lines: new Set(), changes: [] };
  /** The change that the next added or deleted line belongs to. */
  let change: Change | null = null;

  const openChange = (): Change => {
    if (!change) {
      change = { position: newNumber, addedLines: [] };
      hunk.changes.push(change);
    }

    return change;
  };

  for (const line of patch ? patch.split('\n') : []) {
    // "\ No newline at end of file" is about the line before it, not a line of the file.
    if (line.startsWith('\\')) {
      continue;
    }

    if (line.startsWith('@@')) {
      const header = HUNK_HEADER.exec(line);

      if (header) {
        newNumber = Number(header[2]);
        hunk = { lines: new Set(), changes: [] };
        hunks.push(hunk);
        change = null;
      }
    } else if (line.startsWith('-')) {
      openChange();
    } else {
      if (line.startsWith('+')) {
        openChange().addedLines.push(newNumber);
      } else {
        change = null;
      }

      hunk.lines.add(newNumber);
      newLines.push(newNumber);
      newNumber += 1;
    }
  }

  const changedRanges = hunks.flatMap((candidate) => {
    const range = findChangedRange(candidate);

    return range ? [range] : [];
  });

  return { newLines, changedRanges };
}

/** The reasons with which the index gives no map at all. */
const NO_MAP_REASONS: BlastRadiusResponse['reason'][] = ['flag_off', 'no_data', 'index_failed'];

/** The map's caller files in its order, each with all its lines. */
function collectCallerFiles(map: BlastRadiusResponse): CallerFile[] {
  const linesByPath = new Map<string, Set<number>>();

  for (const impact of map.downstream) {
    for (const caller of impact.callers) {
      const lines = linesByPath.get(caller.file) ?? new Set<number>();

      lines.add(caller.line);
      linesByPath.set(caller.file, lines);
    }
  }

  return [...linesByPath].map(([path, lines]) => {
    return {
      path,
      lines: [...lines].sort((first, second) => {
        return first - second;
      }),
    };
  });
}

/**
 * The brief's view of the Blast Radius map; null when there is none. It is incomplete when
 * the index is degraded, lacks files of the PR or doesn't list all callers of a symbol.
 */
export function buildBriefMap(map: BlastRadiusResponse): BriefMap | null {
  if (NO_MAP_REASONS.includes(map.reason)) {
    return null;
  }

  const { files_total: total, files_saved: saved, files_not_indexed: notIndexed } = map.coverage;
  const hasUnlistedCallers = map.downstream.some((impact) => {
    return impact.caller_count > impact.callers.length;
  });

  return {
    summary: map.summary,
    isIncomplete: map.degraded || total > saved || notIndexed > 0 || hasUnlistedCallers,
    callers: collectCallerFiles(map),
    indexedSha: map.indexed_sha,
  };
}

/**
 * Codes of a request that never got to the provider, or whose connection broke before the
 * whole answer arrived.
 */
const NETWORK_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETDOWN',
  'ENETUNREACH',
  'ENOTFOUND',
  'EPIPE',
  'ERR_STREAM_PREMATURE_CLOSE',
  'ETIMEDOUT',
]);

/**
 * How the OpenAI and Anthropic SDKs, which OpenRouter is called with too, wrap a request
 * that got no response. Compared by name, so that no SDK is imported here.
 */
const CONNECTION_ERROR_CLASSES = new Set(['APIConnectionError', 'APIConnectionTimeoutError']);

/** How far a chain of causes is followed. */
const MAX_CAUSE_DEPTH = 5;

/**
 * Whether a model call failed because the provider couldn't be reached, or the connection
 * broke before its answer arrived. An SDK wraps the first and leaves the second as it is,
 * with the reason in the error or in its `cause`.
 */
export function isProviderUnreached(error: unknown, depth = 0): boolean {
  if (!(error instanceof Error) || depth > MAX_CAUSE_DEPTH) {
    return false;
  }

  const { code } = error as { code?: unknown };

  if (CONNECTION_ERROR_CLASSES.has(error.constructor.name)) {
    return true;
  }

  if (typeof code === 'string' && NETWORK_ERROR_CODES.has(code)) {
    return true;
  }

  return isProviderUnreached(error.cause, depth + 1);
}
