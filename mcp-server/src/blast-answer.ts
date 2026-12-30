/** Turns a PR's blast radius into the answer the model reads. Pure: it sends no request and logs nothing. */
import type { BlastRadius, BlastReasonType } from './api-schemas.js';
import { BLAST_SYMBOLS_MAX, BLAST_UNCALLED_SYMBOLS_MAX } from './constants.js';

const INCOMPLETE_INDEX_NOTES: Record<BlastReasonType, string> = {
  flag_off: 'Indexing is switched off in DevDigest, so there is no map.',
  index_failed:
    'The last indexing of this repository failed, so there is no map. The index can be rebuilt from the PR page in DevDigest.',
  index_partial:
    'The index is incomplete or out of date, so callers, endpoints and cron jobs may be missing or wrong. It can be rebuilt from the PR page in DevDigest.',
  repo_too_large:
    'The repository is too large to index in full, so callers, endpoints and cron jobs may be missing.',
  no_data:
    'DevDigest has no usable index of this repository, so there is no map. The index can be built from the PR page in DevDigest.',
};

const NO_FILES_NOTE = 'DevDigest saved no changed files of this pull request, so there is nothing to map.';
const NO_SYMBOLS_NOTE = 'No indexed symbols were found in the changed files.';
const NO_SYMBOLS_INCOMPLETE_NOTE =
  'No indexed symbols were found in the changed files, but the map is incomplete, so some may be missing.';
const NO_CALLERS_NOTE = 'No callers of the changed symbols were found.';
const NO_CALLERS_INCOMPLETE_NOTE = 'No callers were found, but the map is incomplete, so there may be some.';
const UNCALLED_INCOMPLETE_NOTE =
  'The map is incomplete, so callers of the symbols in symbols_without_callers may be missing.';

export interface BlastAnswerSource {
  repoName: string;
  prNumber: number;
  blast: BlastRadius;
}

export function buildBlastAnswer({ repoName, prNumber, blast }: BlastAnswerSource) {
  const shownSymbols = blast.downstream.slice(0, BLAST_SYMBOLS_MAX);
  const uncalledSymbols = listUncalledSymbols(blast);
  const shownUncalled = uncalledSymbols.slice(0, BLAST_UNCALLED_SYMBOLS_MAX);

  const notes = [
    ...buildCoverageNotes(blast),
    ...buildLimitNotes(blast, shownSymbols, uncalledSymbols.length),
    ...buildEmptyNotes(blast, uncalledSymbols.length),
  ];

  return {
    repo: repoName,
    pr: prNumber,
    indexed_commit: blast.indexed_sha,
    totals: blast.totals,
    symbols: shownSymbols.map(formatSymbol),
    symbols_without_callers: shownUncalled,
    ...(notes.length > 0 ? { notes } : {}),
  };
}

function formatSymbol(impact: BlastRadius['downstream'][number]) {
  return {
    symbol: impact.symbol,
    file: impact.file,
    caller_count: impact.caller_count,
    callers: impact.callers.map((caller) => {
      return {
        name: caller.name,
        at: `${caller.file}:${caller.line}`,
        ...(caller.is_test ? { test: true as const } : {}),
      };
    }),
    endpoints: impact.endpoints_affected,
    crons: impact.crons_affected,
  };
}

/**
 * Each symbol once, with its file: two files can each have a symbol of the same name,
 * so both identify one.
 */
function listUncalledSymbols({ changed_symbols: changedSymbols, downstream }: BlastRadius) {
  const listedKeys = new Set(
    downstream.map((impact) => {
      return JSON.stringify([impact.file, impact.symbol]);
    }),
  );
  const uncalled: { symbol: string; file: string }[] = [];

  for (const { name, file } of changedSymbols) {
    const key = JSON.stringify([file, name]);

    if (!listedKeys.has(key)) {
      listedKeys.add(key);
      uncalled.push({ symbol: name, file });
    }
  }

  return uncalled;
}

/** The index or the list of changed files falls short, so "none" may be wrong. The card uses the same rule. */
function checkIsMapIncomplete({ degraded, coverage }: BlastRadius): boolean {
  return degraded || coverage.files_not_indexed > 0 || coverage.files_saved < coverage.files_total;
}

/** What the map can't know: an incomplete index, and changed files it doesn't cover. */
function buildCoverageNotes({ degraded, reason, coverage }: BlastRadius): string[] {
  const notes: string[] = [];

  if (degraded) {
    notes.push(INCOMPLETE_INDEX_NOTES[reason ?? 'index_partial']);
  }

  if (coverage.files_not_indexed === 1) {
    notes.push("1 changed code file isn't in the index.");
  } else if (coverage.files_not_indexed > 1) {
    notes.push(`${coverage.files_not_indexed} changed code files aren't in the index.`);
  }

  if (coverage.files_saved < coverage.files_total) {
    notes.push(`The map covers ${coverage.files_saved} of ${coverage.files_total} changed files.`);
  }

  return notes;
}

/** What was left out of the answer, by this server or by DevDigest's limit of callers per symbol. */
function buildLimitNotes(
  { downstream }: BlastRadius,
  shownSymbols: BlastRadius['downstream'],
  uncalledCount: number,
): string[] {
  const notes: string[] = [];
  const hiddenCallerCount = shownSymbols.reduce((total, impact) => {
    return total + (impact.caller_count - impact.callers.length);
  }, 0);

  if (downstream.length > shownSymbols.length) {
    notes.push(
      `Only the ${shownSymbols.length} highest-ranked of ${downstream.length} symbols with callers are listed. The totals cover all of them.`,
    );
  }

  if (uncalledCount > BLAST_UNCALLED_SYMBOLS_MAX) {
    notes.push(`Only ${BLAST_UNCALLED_SYMBOLS_MAX} of ${uncalledCount} symbols without callers are listed.`);
  }

  if (hiddenCallerCount > 0) {
    notes.push(
      `Callers left out of the listed symbols: ${hiddenCallerCount}. caller_count includes them, but their endpoints and cron jobs aren't listed.`,
    );
  }

  return notes;
}

/** Why there is nothing to list, or what an empty list can't promise. With an incomplete map, "none" isn't a fact. */
function buildEmptyNotes(blast: BlastRadius, uncalledCount: number): string[] {
  const { totals, coverage, downstream } = blast;
  const isIncomplete = checkIsMapIncomplete(blast);

  if (coverage.files_saved === 0) {
    return [NO_FILES_NOTE];
  }

  if (totals.symbols === 0) {
    return [isIncomplete ? NO_SYMBOLS_INCOMPLETE_NOTE : NO_SYMBOLS_NOTE];
  }

  if (downstream.length === 0) {
    return [isIncomplete ? NO_CALLERS_INCOMPLETE_NOTE : NO_CALLERS_NOTE];
  }

  if (isIncomplete && uncalledCount > 0) {
    return [UNCALLED_INCOMPLETE_NOTE];
  }

  return [];
}
