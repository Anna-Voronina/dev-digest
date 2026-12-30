/* Blast radius fixtures for tests: a complete map with one symbol and one caller,
   and builders for other maps. */
import type { BlastRadiusResponse, BlastSymbolImpact, PrHistoryResponse } from "@devdigest/shared";

type CallerType = BlastSymbolImpact["callers"][number];

export function createCaller(file: string, overrides: Partial<CallerType> = {}): CallerType {
  return { name: "handle", file, line: 3, is_test: false, endpoints: [], crons: [], ...overrides };
}

export function createImpact(
  symbol: string,
  callers: CallerType[],
  overrides: Partial<BlastSymbolImpact> = {},
): BlastSymbolImpact {
  return {
    symbol,
    file: `src/${symbol}.ts`,
    callers,
    caller_count: callers.length,
    endpoints_affected: [...new Set(callers.flatMap((caller) => caller.endpoints))],
    crons_affected: [...new Set(callers.flatMap((caller) => caller.crons))],
    ...overrides,
  };
}

/** A complete map. `changed_symbols` and `totals` follow `downstream` unless given. */
export function createBlast(overrides: Partial<BlastRadiusResponse> = {}): BlastRadiusResponse {
  const downstream = overrides.downstream ?? [createImpact("sum", [createCaller("src/service.ts")])];
  const changedSymbols =
    overrides.changed_symbols ??
    downstream.map((impact) => {
      return { name: impact.symbol, file: impact.file, kind: "function" };
    });

  return {
    summary: "",
    totals: {
      symbols: changedSymbols.length,
      callers: downstream.reduce((total, impact) => total + impact.caller_count, 0),
      endpoints: new Set(downstream.flatMap((impact) => impact.endpoints_affected)).size,
      crons: new Set(downstream.flatMap((impact) => impact.crons_affected)).size,
    },
    degraded: false,
    reason: null,
    indexed_sha: "abc1234def5678",
    coverage: { files_total: 1, files_saved: 1, files_not_indexed: 0 },
    ...overrides,
    downstream,
    changed_symbols: changedSymbols,
  };
}

export function createHistory(overrides: Partial<PrHistoryResponse> = {}): PrHistoryResponse {
  return { history: [], files_checked: 1, files_total: 1, ...overrides };
}
