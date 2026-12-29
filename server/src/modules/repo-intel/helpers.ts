/**
 * repo-intel pure rules for the blast radius: no I/O, only the saved index rows
 * that `service.ts` has already read.
 */
import { TEST_PATH_PATTERNS } from '../_shared/constants.js';
import { BFS_DEPTH, MAX_CALLERS_PER_SYMBOL } from './constants.js';
import type {
  BlastCallerRow,
  BlastChangedSymbol,
  BlastResult,
  DegradedReason,
  IndexState,
  SavedIndexValues,
} from './types.js';

/** A saved symbol of a file. */
interface DeclaredSymbol {
  path: string;
  name: string;
  kind: string;
  line: number | null;
}

/** A reference that was resolved to the file declaring the symbol. */
interface ResolvedReference {
  fromPath: string;
  toSymbol: string;
  declFile: string;
  line: number;
  rank: number;
}

/** An import: `fromFile` imports `toFile`. */
interface ImportEdge {
  fromFile: string;
  toFile: string;
}

interface SavedFileFacts {
  filePath: string;
  endpoints: string[];
  crons: string[];
}

/** One changed symbol: its declaring file and its name. */
function buildSymbolKey(file: string, name: string): string {
  return JSON.stringify([file, name]);
}

export function isTestPath(path: string): boolean {
  return TEST_PATH_PATTERNS.some((pattern) => {
    return pattern.test(path);
  });
}

/**
 * The symbols of the changed files, one per file and name. The qualified
 * `Class.method` form is left out, because the bare name already covers it.
 */
export function listChangedSymbols(rows: DeclaredSymbol[]): Omit<BlastChangedSymbol, 'callerCount'>[] {
  const symbols = new Map<string, Omit<BlastChangedSymbol, 'callerCount'>>();

  for (const row of rows) {
    const key = buildSymbolKey(row.path, row.name);

    if (!row.name.includes('.') && !symbols.has(key)) {
      symbols.set(key, { file: row.path, name: row.name, kind: row.kind });
    }
  }

  return [...symbols.values()];
}

/** The closest symbol above the line, or the file's name when there is none. */
function findEnclosingName(symbols: DeclaredSymbol[], file: string, line: number): string {
  let closest: DeclaredSymbol | undefined;

  for (const symbol of symbols) {
    const symbolLine = symbol.line ?? 0;

    if (symbol.name.includes('.') || symbolLine > line) {
      continue;
    }

    if (!closest || symbolLine > (closest.line ?? 0)) {
      closest = symbol;
    }
  }

  return closest?.name ?? file.split('/').pop() ?? file;
}

/**
 * Turn resolved references into caller rows.
 *
 * - A function that calls a symbol several times is one row, at the lowest line.
 * - A symbol's own file is never among its callers.
 * - Tests come last, so they never push another caller out of the limit.
 * - The limit holds per symbol and declaring file; `callerCounts` is taken
 *   before it.
 */
export function buildCallers(
  references: ResolvedReference[],
  callerFileSymbols: DeclaredSymbol[],
): {
  callers: BlastCallerRow[];
  countCallers: (file: string, name: string) => number;
} {
  const symbolsByFile = new Map<string, DeclaredSymbol[]>();

  for (const symbol of callerFileSymbols) {
    const fileSymbols = symbolsByFile.get(symbol.path);

    if (fileSymbols) {
      fileSymbols.push(symbol);
    } else {
      symbolsByFile.set(symbol.path, [symbol]);
    }
  }

  const uniqueRows = new Map<string, BlastCallerRow>();

  for (const reference of references) {
    const { fromPath, toSymbol, declFile, line, rank } = reference;

    if (fromPath === declFile) {
      continue;
    }

    const enclosing = findEnclosingName(symbolsByFile.get(fromPath) ?? [], fromPath, line);
    const key = JSON.stringify([fromPath, enclosing, toSymbol, declFile]);
    const known = uniqueRows.get(key);

    if (!known || line < known.line) {
      uniqueRows.set(key, {
        file: fromPath,
        symbol: enclosing,
        viaSymbol: toSymbol,
        viaFile: declFile,
        line,
        rank,
        isTest: isTestPath(fromPath),
      });
    }
  }

  const sortedRows = [...uniqueRows.values()].sort((first, second) => {
    return (
      Number(first.isTest) - Number(second.isTest) ||
      second.rank - first.rank ||
      first.file.localeCompare(second.file) ||
      first.line - second.line
    );
  });

  const counts = new Map<string, number>();

  const callers = sortedRows.filter((row) => {
    const key = buildSymbolKey(row.viaFile, row.viaSymbol);
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);

    return count <= MAX_CALLERS_PER_SYMBOL;
  });

  return {
    callers,
    countCallers: (file, name) => {
      return counts.get(buildSymbolKey(file, name)) ?? 0;
    },
  };
}

/** The file itself and the files that import it, in at most `BFS_DEPTH` steps. */
function listReachedFiles(start: string, importers: Map<string, string[]>): string[] {
  const reached = new Set([start]);
  let frontier = [start];

  // The start file is step 1.
  for (let step = 1; step < BFS_DEPTH; step += 1) {
    const next: string[] = [];

    for (const file of frontier) {
      for (const importer of importers.get(file) ?? []) {
        if (!reached.has(importer)) {
          reached.add(importer);
          next.push(importer);
        }
      }
    }

    frontier = next;
  }

  return [...reached];
}

/**
 * Per caller file, the endpoints and cron jobs of the files reached from it. A
 * test file never adds any. A caller file that reaches none has no entry.
 */
export function mergeFactsByCallerFile(
  callerFiles: string[],
  edges: ImportEdge[],
  facts: SavedFileFacts[],
): BlastResult['factsByFile'] {
  const importers = new Map<string, string[]>();

  for (const edge of edges) {
    const known = importers.get(edge.toFile);

    if (known) {
      known.push(edge.fromFile);
    } else {
      importers.set(edge.toFile, [edge.fromFile]);
    }
  }

  const factsByPath = new Map(
    facts.map((fact) => {
      return [fact.filePath, fact];
    }),
  );
  const merged: BlastResult['factsByFile'] = {};

  for (const callerFile of callerFiles) {
    const endpoints = new Set<string>();
    const crons = new Set<string>();

    for (const file of listReachedFiles(callerFile, importers)) {
      if (isTestPath(file)) {
        continue;
      }

      const fileFacts = factsByPath.get(file);

      for (const endpoint of fileFacts?.endpoints ?? []) {
        endpoints.add(endpoint);
      }

      for (const cron of fileFacts?.crons ?? []) {
        crons.add(cron);
      }
    }

    if (endpoints.size > 0 || crons.size > 0) {
      merged[callerFile] = { endpoints: [...endpoints], crons: [...crons] };
    }
  }

  return merged;
}

/** The index state that readers get, from the saved values. */
export function buildIndexState(values: SavedIndexValues, updatedAt: Date): IndexState {
  const { stats, status } = values;
  const durationMs = typeof stats.durationMs === 'number' ? stats.durationMs : 0;
  const reason = typeof stats.reason === 'string' ? stats.reason : undefined;
  // A persisted row is the "real" index state. We only mark it `degraded`
  // when the indexer itself stamped status='degraded'|'failed' (e.g. the
  // repo had no clone). 'partial' is still a working index — no degraded
  // flag, but it does say why it is incomplete.
  const isDegraded = status === 'degraded' || status === 'failed';
  const isPartial = status === 'partial';
  const savedReason = stats.degradedReason as DegradedReason | undefined;

  return {
    repoId: values.repoId,
    status,
    filesIndexed: values.filesIndexed,
    filesSkipped: values.filesSkipped,
    durationMs,
    reason,
    lastIndexedSha: values.lastIndexedSha,
    indexerVersion: values.indexerVersion,
    updatedAt,
    degraded: isDegraded ? true : undefined,
    degradedReason: isDegraded
      ? (savedReason ?? 'index_failed')
      : isPartial
        ? (savedReason ?? 'index_partial')
        : undefined,
  };
}
