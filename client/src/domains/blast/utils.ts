import type { BlastRadiusResponse, BlastSymbolImpact, ChangedSymbol } from "@devdigest/shared";
import { BLAST_GRAPH_SIZES, EXPAND_ALL_MAX_CALLERS } from "./constants";
import type {
  BlastColumnKind,
  IBlastFileBox,
  IBlastGraph,
  IBlastGraphLayout,
  IBlastLink,
  IBlastMapMessage,
  IBlastPath,
  IBlastRect,
  IBlastTargetBox,
} from "./types";

/** Tells symbols apart: two files can declare the same name. */
export function getSymbolKey(file: string, name: string): string {
  return JSON.stringify([file, name]);
}

/** The changed symbols that have no callers, each one once, in the order of the map. */
export function listSymbolsWithoutCallers(
  blast: Pick<BlastRadiusResponse, "changed_symbols" | "downstream">,
): ChangedSymbol[] {
  const listedKeys = new Set(
    blast.downstream.map((impact) => {
      return getSymbolKey(impact.file, impact.symbol);
    }),
  );

  return blast.changed_symbols.filter((changedSymbol) => {
    const key = getSymbolKey(changedSymbol.file, changedSymbol.name);

    if (listedKeys.has(key)) {
      return false;
    }

    listedKeys.add(key);
    return true;
  });
}

/** The callers the map lists. A symbol's `caller_count` can be higher than its list. */
export function countShownCallers(downstream: BlastSymbolImpact[]): number {
  return downstream.reduce((total, impact) => {
    return total + impact.callers.length;
  }, 0);
}

/** True with few enough shown callers to have every symbol open, or in the graph, at once. */
export function checkShowsAllSymbols(downstream: BlastSymbolImpact[]): boolean {
  return countShownCallers(downstream) <= EXPAND_ALL_MAX_CALLERS;
}

/** True when another listed symbol has the same name, so only its file tells them apart. */
export function checkHasNamesake(downstream: BlastSymbolImpact[], impact: BlastSymbolImpact): boolean {
  return downstream.some((other) => {
    return other !== impact && other.symbol === impact.symbol;
  });
}

/** True when the index is incomplete, or the map covers only part of the PR. */
export function checkIsMapIncomplete({
  degraded,
  coverage,
}: Pick<BlastRadiusResponse, "degraded" | "coverage">): boolean {
  return degraded || coverage.files_not_indexed > 0 || coverage.files_saved < coverage.files_total;
}

/** Indexing that is switched off leaves nothing to rebuild. */
export function checkCanRebuild({ reason }: Pick<BlastRadiusResponse, "reason">): boolean {
  return reason !== "flag_off";
}

/** True when a rebuild can make the map more complete. Unsaved PR files aren't one of those cases. */
export function checkCanRebuildHelp(
  blast: Pick<BlastRadiusResponse, "degraded" | "reason" | "coverage">,
): boolean {
  return checkCanRebuild(blast) && (blast.degraded || blast.coverage.files_not_indexed > 0);
}

/** With an incomplete map and nothing listed, "no callers" isn't a fact. */
export function checkIsUnsureOfCallers(
  blast: Pick<BlastRadiusResponse, "degraded" | "coverage" | "downstream">,
): boolean {
  return blast.downstream.length === 0 && checkIsMapIncomplete(blast);
}

/** What to say instead of the list, or null when there are callers to list. */
export function getMapMessage(blast: BlastRadiusResponse): IBlastMapMessage | null {
  const isIncomplete = checkIsMapIncomplete(blast);

  if (blast.coverage.files_saved === 0) {
    return { key: "noFiles" };
  }

  if (blast.changed_symbols.length === 0) {
    return { key: isIncomplete ? "noSymbolsIncomplete" : "noSymbols" };
  }

  if (blast.downstream.length === 0) {
    return {
      key: isIncomplete ? "noDownstreamIncomplete" : "noDownstream",
      values: { count: blast.totals.symbols },
    };
  }

  return null;
}

/**
 * The boxes of the graph and the paths between them, in the order of the list. A box
 * with the same content exists once. `changedSymbols` gives the symbols their kind.
 */
export function buildBlastGraph(downstream: BlastSymbolImpact[], changedSymbols: ChangedSymbol[]): IBlastGraph {
  const kinds = new Map(
    changedSymbols.map((changedSymbol) => {
      return [getSymbolKey(changedSymbol.file, changedSymbol.name), changedSymbol.kind];
    }),
  );
  const files = new Map<string, IBlastFileBox>();
  const endpoints = new Map<string, IBlastTargetBox>();
  const crons = new Map<string, IBlastTargetBox>();
  const paths = new Map<string, IBlastPath>();

  const symbols = downstream.map((impact) => {
    const key = getSymbolKey(impact.file, impact.symbol);
    const symbolId = `symbol:${key}`;

    for (const caller of impact.callers) {
      const fileId = `file:${caller.file}`;
      const callerId = `caller:${JSON.stringify([caller.file, caller.name, caller.line])}`;
      const fileBox = files.get(fileId) ?? { id: fileId, file: caller.file, callers: [] };
      files.set(fileId, fileBox);

      const isListed = fileBox.callers.some((listed) => {
        return listed.id === callerId;
      });

      if (!isListed) {
        const { name, file, line, is_test: isTest } = caller;
        fileBox.callers.push({ id: callerId, name, file, line, isTest });
      }

      const targetIds: (string | null)[] = [];

      for (const text of caller.endpoints) {
        const id = `endpoint:${text}`;
        endpoints.set(id, { id, text });
        targetIds.push(id);
      }

      for (const text of caller.crons) {
        const id = `cron:${text}`;
        crons.set(id, { id, text });
        targetIds.push(id);
      }

      for (const targetId of targetIds.length > 0 ? targetIds : [null]) {
        paths.set(JSON.stringify([symbolId, callerId, targetId]), { symbolId, callerId, fileId, targetId });
      }
    }

    return { id: symbolId, name: impact.symbol, kind: kinds.get(key) ?? "", file: impact.file };
  });

  return {
    symbols,
    files: [...files.values()],
    endpoints: [...endpoints.values()],
    crons: [...crons.values()],
    paths: [...paths.values()],
  };
}

export function getBlastLinkId(fromId: string, toId: string): string {
  return JSON.stringify([fromId, toId]);
}

/** Where each column starts. */
function getColumnOffsets(): Record<BlastColumnKind, number> {
  const { columnWidths, columnGap } = BLAST_GRAPH_SIZES;
  const callers = columnWidths.symbols + columnGap;
  const endpoints = callers + columnWidths.callers + columnGap;

  return { symbols: 0, callers, endpoints, crons: endpoints + columnWidths.endpoints + columnGap };
}

/** A curve that leaves and arrives horizontally. */
function drawCurve(startX: number, startY: number, endX: number, endY: number): string {
  const middleX = (startX + endX) / 2;

  return `M ${startX} ${startY} C ${middleX} ${startY}, ${middleX} ${endY}, ${endX} ${endY}`;
}

function getMiddleY(rect: IBlastRect): number {
  return rect.y + rect.height / 2;
}

/**
 * Positions every box and line. Symbols and caller files stack from the top. Endpoints
 * and cron jobs share one sequence of rows, so a row holds one box: a line to a cron job
 * bends before the endpoint column and crosses it where there is no box.
 */
export function layoutBlastGraph(graph: IBlastGraph): IBlastGraphLayout {
  const { columnWidths, columnGap, rowGap, boxHeight, fileHeaderHeight, callerHeight, fileBottomPadding } =
    BLAST_GRAPH_SIZES;
  const offsets = getColumnOffsets();
  const rects = new Map<string, IBlastRect>();
  const rowPitch = boxHeight + rowGap;

  graph.symbols.forEach((symbol, index) => {
    rects.set(symbol.id, { x: offsets.symbols, y: index * rowPitch, width: columnWidths.symbols, height: boxHeight });
  });

  let fileTop = 0;

  for (const fileBox of graph.files) {
    const height = fileHeaderHeight + fileBox.callers.length * callerHeight + fileBottomPadding;
    rects.set(fileBox.id, { x: offsets.callers, y: fileTop, width: columnWidths.callers, height });

    fileBox.callers.forEach((caller, index) => {
      const y = fileTop + fileHeaderHeight + index * callerHeight;
      rects.set(caller.id, { x: offsets.callers, y, width: columnWidths.callers, height: callerHeight });
    });

    fileTop += height + rowGap;
  }

  const cronIds = new Set(
    graph.crons.map((cron) => {
      return cron.id;
    }),
  );
  const targetIdsByFile = new Map<string, Set<string>>();

  for (const { fileId, targetId } of graph.paths) {
    if (targetId) {
      const targetIds = targetIdsByFile.get(fileId) ?? new Set<string>();
      targetIdsByFile.set(fileId, targetIds.add(targetId));
    }
  }

  let rowCount = 0;

  for (const fileBox of graph.files) {
    // Endpoints first, then cron jobs.
    const orderedIds = [...(targetIdsByFile.get(fileBox.id) ?? [])].sort((first, second) => {
      return Number(cronIds.has(first)) - Number(cronIds.has(second));
    });

    for (const targetId of orderedIds) {
      if (rects.has(targetId)) {
        continue;
      }

      const column = cronIds.has(targetId) ? "crons" : "endpoints";
      rects.set(targetId, {
        x: offsets[column],
        y: rowCount * rowPitch,
        width: columnWidths[column],
        height: boxHeight,
      });
      rowCount += 1;
    }
  }

  const links = new Map<string, IBlastLink>();

  for (const { symbolId, callerId, fileId, targetId } of graph.paths) {
    const symbolRect = rects.get(symbolId)!;
    const fileRect = rects.get(fileId)!;
    const callerLinkId = getBlastLinkId(symbolId, callerId);

    links.set(callerLinkId, {
      id: callerLinkId,
      curve: drawCurve(
        symbolRect.x + symbolRect.width,
        getMiddleY(symbolRect),
        fileRect.x,
        getMiddleY(rects.get(callerId)!),
      ),
    });

    if (!targetId) {
      continue;
    }

    const targetRect = rects.get(targetId)!;
    const targetLinkId = getBlastLinkId(fileId, targetId);
    const startX = fileRect.x + fileRect.width;
    const targetY = getMiddleY(targetRect);
    const curve = cronIds.has(targetId)
      ? `${drawCurve(startX, getMiddleY(fileRect), startX + columnGap, targetY)} H ${targetRect.x}`
      : drawCurve(startX, getMiddleY(fileRect), targetRect.x, targetY);

    links.set(targetLinkId, { id: targetLinkId, curve });
  }

  const bottoms = [...rects.values()].map((rect) => {
    return rect.y + rect.height;
  });

  return {
    width: offsets.crons + columnWidths.crons,
    height: Math.max(0, ...bottoms),
    rects,
    links: [...links.values()],
  };
}

/**
 * The ids of all boxes and lines on the paths through the active box. Empty when no
 * box is active, or the graph doesn't have it.
 */
export function getHighlightedIds(graph: IBlastGraph, activeId: string | null): Set<string> {
  const highlightedIds = new Set<string>();

  // A path without a target has a null `targetId`, which "no active box" would match.
  if (!activeId) {
    return highlightedIds;
  }

  for (const { symbolId, callerId, fileId, targetId } of graph.paths) {
    if (activeId !== symbolId && activeId !== callerId && activeId !== fileId && activeId !== targetId) {
      continue;
    }

    highlightedIds.add(symbolId).add(callerId).add(fileId).add(getBlastLinkId(symbolId, callerId));

    if (targetId) {
      highlightedIds.add(targetId).add(getBlastLinkId(fileId, targetId));
    }
  }

  return highlightedIds;
}

/**
 * What the lines of each box lead to, as text: the callers of a symbol, or the files an
 * endpoint or a cron job is reached through. By box id, in one pass over the paths.
 */
export function buildConnectedNames(graph: IBlastGraph): Map<string, string[]> {
  const callerNames = new Map(
    graph.files.flatMap((fileBox) => {
      return fileBox.callers.map((caller) => {
        return [caller.id, `${caller.name} (${caller.file}:${caller.line})`] as const;
      });
    }),
  );
  const filePaths = new Map(
    graph.files.map((fileBox) => {
      return [fileBox.id, fileBox.file] as const;
    }),
  );
  // Sets, so that a text shows once, where it came first.
  const namesByBox = new Map<string, Set<string>>();
  const addName = (boxId: string, name: string) => {
    const names = namesByBox.get(boxId) ?? new Set<string>();
    namesByBox.set(boxId, names.add(name));
  };

  for (const { symbolId, callerId, fileId, targetId } of graph.paths) {
    addName(symbolId, callerNames.get(callerId)!);

    if (targetId) {
      addName(targetId, filePaths.get(fileId)!);
    }
  }

  return new Map(
    [...namesByBox].map(([boxId, names]) => {
      return [boxId, [...names]];
    }),
  );
}
