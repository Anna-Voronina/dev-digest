/** blast pure rules: callers grouped by changed symbol, and the choice of prior PRs. */
import type {
  BlastCallerImpact,
  BlastRadiusResponse,
  BlastSymbolImpact,
  PrHistoryItem,
  PullTouchingFiles,
  PullsTouchingFiles,
} from '@devdigest/shared';
import { HISTORY_FILES_LIMIT, HISTORY_PULLS_LIMIT } from './constants.js';
import type { BlastPr, IndexBlast } from './types.js';

/** What is known about the PR's files, apart from the index. */
export interface PrFileCounts {
  /** Files the PR has on GitHub. */
  filesCount: number;
  /** Files of the PR that are saved. */
  filesSaved: number;
}

type ChangedSymbolRow = IndexBlast['changedSymbols'][number];

interface RankedImpact {
  impact: BlastSymbolImpact;
  /** The highest rank among the symbol's callers. */
  topRank: number;
}

/** One changed symbol: its declaring file and its name. */
function buildSymbolKey(file: string, name: string): string {
  return JSON.stringify([file, name]);
}

/** The values of all lists, each once, in the order they first appear. */
function mergeUnique(lists: string[][]): string[] {
  return [...new Set(lists.flat())];
}

function formatCount(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function groupCallersBySymbol(callers: IndexBlast['callers']): Map<string, IndexBlast['callers']> {
  const groups = new Map<string, IndexBlast['callers']>();

  for (const caller of callers) {
    const key = buildSymbolKey(caller.viaFile, caller.viaSymbol);
    const group = groups.get(key);

    if (group) {
      group.push(caller);
    } else {
      groups.set(key, [caller]);
    }
  }

  return groups;
}

/** One symbol with its callers, and what is reached through their files. */
function buildSymbolImpact(
  symbol: ChangedSymbolRow,
  rows: IndexBlast['callers'],
  factsByFile: IndexBlast['factsByFile'],
): RankedImpact {
  const callers: BlastCallerImpact[] = rows.map((row) => {
    const facts = factsByFile[row.file];

    return {
      name: row.symbol,
      file: row.file,
      line: row.line,
      is_test: row.isTest,
      endpoints: facts?.endpoints ?? [],
      crons: facts?.crons ?? [],
    };
  });
  const endpoints = callers.map((caller) => {
    return caller.endpoints;
  });
  const crons = callers.map((caller) => {
    return caller.crons;
  });
  const ranks = rows.map((row) => {
    return row.rank;
  });

  return {
    impact: {
      symbol: symbol.name,
      file: symbol.file,
      callers,
      caller_count: symbol.callerCount,
      endpoints_affected: mergeUnique(endpoints),
      crons_affected: mergeUnique(crons),
    },
    topRank: Math.max(...ranks),
  };
}

/** The most important caller first, then the number of callers, the name and the file. */
function compareImpacts(first: RankedImpact, second: RankedImpact): number {
  return (
    second.topRank - first.topRank ||
    second.impact.caller_count - first.impact.caller_count ||
    first.impact.symbol.localeCompare(second.impact.symbol) ||
    first.impact.file.localeCompare(second.impact.file)
  );
}

/** Turn the facade's answer into the map that the route sends. */
export function buildBlastRadius(blast: IndexBlast, counts: PrFileCounts): BlastRadiusResponse {
  const callersBySymbol = groupCallersBySymbol(blast.callers);
  const rankedImpacts: RankedImpact[] = [];

  for (const symbol of blast.changedSymbols) {
    const rows = callersBySymbol.get(buildSymbolKey(symbol.file, symbol.name));

    if (rows) {
      rankedImpacts.push(buildSymbolImpact(symbol, rows, blast.factsByFile));
    }
  }

  const downstream = rankedImpacts.sort(compareImpacts).map((ranked) => {
    return ranked.impact;
  });
  const endpoints = downstream.map((impact) => {
    return impact.endpoints_affected;
  });
  const crons = downstream.map((impact) => {
    return impact.crons_affected;
  });
  const totals = {
    symbols: blast.changedSymbols.length,
    callers: blast.changedSymbols.reduce((sum, symbol) => {
      return sum + symbol.callerCount;
    }, 0),
    endpoints: mergeUnique(endpoints).length,
    crons: mergeUnique(crons).length,
  };

  return {
    changed_symbols: blast.changedSymbols.map(({ name, file, kind }) => {
      return { name, file, kind };
    }),
    downstream,
    summary:
      `${formatCount(totals.symbols, 'changed symbol')} with ${formatCount(totals.callers, 'caller')}, ` +
      `reaching ${formatCount(totals.endpoints, 'endpoint')} and ${formatCount(totals.crons, 'cron job')}.`,
    totals,
    degraded: blast.degraded,
    reason: blast.reason ?? null,
    indexed_sha: blast.indexedSha,
    coverage: {
      files_total: Math.max(counts.filesCount, counts.filesSaved),
      files_saved: counts.filesSaved,
      files_not_indexed: blast.notIndexedFiles.length,
    },
  };
}

/** The files to look up prior PRs for: the most added and deleted lines first, then by path. */
export function selectHistoryPaths(files: BlastPr['files']): string[] {
  return [...files]
    .sort((first, second) => {
      return (
        second.additions + second.deletions - (first.additions + first.deletions) ||
        first.path.localeCompare(second.path)
      );
    })
    .slice(0, HISTORY_FILES_LIMIT)
    .map((file) => {
      return file.path;
    });
}

/**
 * The newest prior PRs, without the current one. For a merged PR, only those
 * merged before it.
 */
export function buildPriorPulls(found: PullsTouchingFiles, currentNumber: number): PrHistoryItem[] {
  const cutoff = found.currentMergedAt === null ? Infinity : Date.parse(found.currentMergedAt);
  const isPrior = (pull: PullTouchingFiles) => {
    return pull.number !== currentNumber && Date.parse(pull.merged_at) < cutoff;
  };

  return found.pulls
    .filter(isPrior)
    .sort((first, second) => {
      return Date.parse(second.merged_at) - Date.parse(first.merged_at);
    })
    .slice(0, HISTORY_PULLS_LIMIT)
    .map((pull) => {
      return {
        pr_number: pull.number,
        title: pull.title,
        merged_at: pull.merged_at,
        author: pull.author,
        files_overlap: pull.paths,
        notes: '',
      };
    });
}
