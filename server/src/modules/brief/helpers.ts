import type { LineRange } from './types.js';

/** The same header the client's diff viewer reads. */
const HUNK_HEADER = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

interface Hunk {
  /** Lines the new version still has. */
  lines: Set<number>;
  addedLines: number[];
  /** For each deleted line, the number of the line that would come next. */
  deletedAt: number[];
}

/** One range per hunk, from its first to its last changed line. */
function findChangedRange({ lines, addedLines, deletedAt }: Hunk): LineRange | null {
  let changedLines = addedLines;

  // A hunk that only deletes: the closest lines that are still there.
  if (changedLines.length === 0) {
    changedLines = deletedAt.flatMap((position) => {
      const closest = [position, position - 1].find((line) => {
        return lines.has(line);
      });

      return closest === undefined ? [] : [closest];
    });
  }

  if (changedLines.length === 0) {
    return null;
  }

  // Both lists are built in ascending order.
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
  let hunk: Hunk = { lines: new Set(), addedLines: [], deletedAt: [] };

  for (const line of patch ? patch.split('\n') : []) {
    // "\ No newline at end of file" is about the line before it, not a line of the file.
    if (line.startsWith('\\')) {
      continue;
    }

    if (line.startsWith('@@')) {
      const header = HUNK_HEADER.exec(line);

      if (header) {
        newNumber = Number(header[2]);
        hunk = { lines: new Set(), addedLines: [], deletedAt: [] };
        hunks.push(hunk);
      }
    } else if (line.startsWith('-')) {
      hunk.deletedAt.push(newNumber);
    } else {
      if (line.startsWith('+')) {
        hunk.addedLines.push(newNumber);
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
