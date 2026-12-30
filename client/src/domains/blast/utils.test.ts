import { describe, it, expect } from "vitest";
import type { BlastRadiusResponse } from "@devdigest/shared";
import { createBlast, createCaller, createImpact } from "@/test/blast";
import type { IBlastGraph, IBlastRect } from "./types";
import {
  buildBlastGraph,
  buildConnectedNames,
  checkCanRebuild,
  checkCanRebuildHelp,
  checkHasNamesake,
  checkIsMapIncomplete,
  checkIsUnsureOfCallers,
  checkShowsAllSymbols,
  countShownCallers,
  getBlastLinkId,
  getHighlightedIds,
  getMapMessage,
  getSymbolKey,
  layoutBlastGraph,
  listSymbolsWithoutCallers,
} from "./utils";

const COMPLETE = { files_total: 2, files_saved: 2, files_not_indexed: 0 };

/** The three ways a map can be incomplete, each on its own. */
const INCOMPLETE_MAPS: [string, Partial<BlastRadiusResponse>][] = [
  ["a degraded index", { degraded: true, reason: "index_partial" }],
  ["files that aren't in the index", { coverage: { ...COMPLETE, files_not_indexed: 1 } }],
  ["unsaved PR files", { coverage: { ...COMPLETE, files_total: 3 } }],
];

function createCallers(count: number) {
  return Array.from({ length: count }, (_, index) => createCaller(`src/use-${index}.ts`));
}

describe("rules for the list", () => {
  it("lists each symbol without callers once, also when a namesake has callers", () => {
    const blast = createBlast({
      downstream: [createImpact("format", [createCaller("src/use.ts")], { file: "src/a.ts" })],
      changed_symbols: [
        { name: "format", file: "src/a.ts", kind: "function" },
        { name: "format", file: "src/b.ts", kind: "function" },
        { name: "parse", file: "src/a.ts", kind: "function" },
        { name: "parse", file: "src/a.ts", kind: "method" },
      ],
    });

    const uncalled = listSymbolsWithoutCallers(blast);

    expect(uncalled.map((symbol) => [symbol.name, symbol.file])).toEqual([
      ["format", "src/b.ts"],
      ["parse", "src/a.ts"],
    ]);
  });

  it("opens all symbols with at most 20 listed callers, whatever their total is", () => {
    const twenty = [createImpact("sum", createCallers(20), { caller_count: 90 })];
    const twentyOne = [createImpact("sum", createCallers(20)), createImpact("title", createCallers(1))];

    expect(countShownCallers(twentyOne)).toBe(21);
    expect(checkShowsAllSymbols(twenty)).toBe(true);
    expect(checkShowsAllSymbols(twentyOne)).toBe(false);
  });

  it("sees a namesake only in another entry", () => {
    const first = createImpact("format", [], { file: "src/a.ts" });
    const second = createImpact("format", [], { file: "src/b.ts" });

    expect(checkHasNamesake([first, second], first)).toBe(true);
    expect(checkHasNamesake([first, createImpact("parse", [])], first)).toBe(false);
  });

  it("calls a complete map complete", () => {
    expect(checkIsMapIncomplete(createBlast())).toBe(false);
    expect(checkIsUnsureOfCallers(createBlast({ downstream: [] }))).toBe(false);
  });

  it.each(INCOMPLETE_MAPS)("calls a map with %s incomplete, and unsure only without callers", (_name, overrides) => {
    expect(checkIsMapIncomplete(createBlast(overrides))).toBe(true);
    expect(checkIsUnsureOfCallers(createBlast({ ...overrides, downstream: [] }))).toBe(true);
    expect(checkIsUnsureOfCallers(createBlast(overrides))).toBe(false);
  });

  it("picks the message for each state", () => {
    const symbols = [{ name: "sum", file: "src/a.ts", kind: "function" }];
    const degraded = { degraded: true, reason: "no_data" as const };

    expect(getMapMessage(createBlast({ coverage: { ...COMPLETE, files_saved: 0 } }))).toEqual({ key: "noFiles" });
    expect(getMapMessage(createBlast({ downstream: [] }))).toEqual({ key: "noSymbols" });
    expect(getMapMessage(createBlast({ downstream: [], ...degraded }))).toEqual({ key: "noSymbolsIncomplete" });
    expect(getMapMessage(createBlast({ downstream: [], changed_symbols: symbols }))).toEqual({
      key: "noDownstream",
      values: { count: 1 },
    });
    expect(getMapMessage(createBlast({ downstream: [], changed_symbols: symbols, ...degraded }))).toEqual({
      key: "noDownstreamIncomplete",
      values: { count: 1 },
    });
    expect(getMapMessage(createBlast())).toBeNull();
  });

  it("offers a rebuild unless indexing is off, and calls it a help only when it can add something", () => {
    const [degraded, notIndexed, unsaved] = INCOMPLETE_MAPS.map(([, overrides]) => createBlast(overrides));
    const switchedOff = createBlast({ degraded: true, reason: "flag_off" });

    expect(checkCanRebuild(createBlast())).toBe(true);
    expect(checkCanRebuild(switchedOff)).toBe(false);
    expect([createBlast(), degraded!, notIndexed!, unsaved!, switchedOff].map(checkCanRebuildHelp)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });
});

/** Three caller files, five endpoints and two cron jobs. `quiet.ts` reaches nothing. */
const DOWNSTREAM = [
  createImpact("sum", [
    createCaller("src/routes.ts", { name: "list", line: 4, endpoints: ["GET /a", "GET /b"], crons: ["0 1 * * *"] }),
    createCaller("src/routes.ts", { name: "create", line: 9, endpoints: ["GET /a", "GET /b"], crons: ["0 1 * * *"] }),
    createCaller("src/quiet.ts", { name: "idle", line: 2 }),
  ]),
  createImpact("title", [
    createCaller("src/jobs.ts", {
      name: "run",
      line: 7,
      endpoints: ["GET /a", "GET /c", "GET /d", "GET /e"],
      crons: ["0 1 * * *", "0 2 * * *"],
    }),
    createCaller("src/routes.ts", { name: "create", line: 11, endpoints: ["GET /a", "GET /b"], crons: ["0 1 * * *"] }),
  ]),
];

const GRAPH = buildBlastGraph(DOWNSTREAM, [
  { name: "sum", file: "src/sum.ts", kind: "function" },
  { name: "title", file: "src/title.ts", kind: "method" },
]);

/** The id of a box by its visible text; callers as `name:line`. */
function findId(graph: IBlastGraph, text: string): string {
  const boxes = [
    ...graph.symbols.map((symbol) => [symbol.name, symbol.id]),
    ...graph.files.map((fileBox) => [fileBox.file, fileBox.id]),
    ...graph.files.flatMap((fileBox) => fileBox.callers.map((caller) => [`${caller.name}:${caller.line}`, caller.id])),
    ...[...graph.endpoints, ...graph.crons].map((target) => [target.text, target.id]),
  ];
  const found = boxes.find(([label]) => label === text);

  if (!found) {
    throw new Error(`No box "${text}"`);
  }

  return found[1]!;
}

/** The texts of the highlighted boxes, sorted. */
function listHighlighted(text: string): string[] {
  const highlighted = getHighlightedIds(GRAPH, findId(GRAPH, text));
  const texts = [
    "sum",
    "title",
    "src/routes.ts",
    "src/quiet.ts",
    "src/jobs.ts",
    "list:4",
    "create:9",
    "create:11",
    "idle:2",
    "run:7",
    "GET /a",
    "GET /b",
    "GET /c",
    "GET /d",
    "GET /e",
    "0 1 * * *",
    "0 2 * * *",
  ];

  return texts.filter((candidate) => highlighted.has(findId(GRAPH, candidate))).sort();
}

describe("the names a box is connected to", () => {
  it("gives a symbol its callers, and an endpoint or cron job the files it is reached through", () => {
    const names = buildConnectedNames(GRAPH);
    function getNames(text: string) {
      return names.get(findId(GRAPH, text));
    }

    expect(getNames("sum")).toEqual([
      "list (src/routes.ts:4)",
      "create (src/routes.ts:9)",
      "idle (src/quiet.ts:2)",
    ]);
    expect(getNames("title")).toEqual(["run (src/jobs.ts:7)", "create (src/routes.ts:11)"]);
    // Reached through `routes.ts` three times, and listed once.
    expect(getNames("GET /a")).toEqual(["src/routes.ts", "src/jobs.ts"]);
    expect(getNames("GET /c")).toEqual(["src/jobs.ts"]);
    expect(getNames("0 1 * * *")).toEqual(["src/routes.ts", "src/jobs.ts"]);
    expect(getNames("0 2 * * *")).toEqual(["src/jobs.ts"]);
  });

  it("follows the order of the paths, not of the boxes, and has no entry for a box without paths", () => {
    const createFileBox = (name: string) => {
      const caller = { id: `caller:${name}`, name, file: `${name}.ts`, line: 1, isTest: false };

      return { id: `file:${name}`, file: `${name}.ts`, callers: [caller] };
    };
    const createPathVia = (name: string) => {
      return { symbolId: "symbol", callerId: `caller:${name}`, fileId: `file:${name}`, targetId: "endpoint" };
    };

    const names = buildConnectedNames({
      symbols: [
        { id: "symbol", name: "sum", kind: "function", file: "sum.ts" },
        { id: "lonely", name: "spare", kind: "function", file: "sum.ts" },
      ],
      files: [createFileBox("first"), createFileBox("second")],
      endpoints: [{ id: "endpoint", text: "GET /a" }],
      crons: [{ id: "cron", text: "0 1 * * *" }],
      paths: [createPathVia("second"), createPathVia("first"), createPathVia("second")],
    });

    expect([...names]).toEqual([
      ["symbol", ["second (second.ts:1)", "first (first.ts:1)"]],
      ["endpoint", ["second.ts", "first.ts"]],
    ]);
  });
});

describe("the graph", () => {
  it("has one box per file with its callers, and one per shared endpoint or cron job", () => {
    expect(GRAPH.files.map((fileBox) => [fileBox.file, fileBox.callers.map((caller) => caller.line)])).toEqual([
      ["src/routes.ts", [4, 9, 11]],
      ["src/quiet.ts", [2]],
      ["src/jobs.ts", [7]],
    ]);
    expect(GRAPH.endpoints.map((box) => box.text)).toEqual(["GET /a", "GET /b", "GET /c", "GET /d", "GET /e"]);
    expect(GRAPH.crons.map((box) => box.text)).toEqual(["0 1 * * *", "0 2 * * *"]);
    expect(GRAPH.symbols.map((symbol) => [symbol.name, symbol.kind])).toEqual([
      ["sum", "function"],
      ["title", "method"],
    ]);
  });

  it("highlights the paths through each kind of box", () => {
    expect(listHighlighted("sum")).toEqual(
      ["0 1 * * *", "GET /a", "GET /b", "create:9", "idle:2", "list:4", "src/quiet.ts", "src/routes.ts", "sum"],
    );
    // A caller: its symbol, its file and what the file reaches, without the file's other callers.
    expect(listHighlighted("list:4")).toEqual(["0 1 * * *", "GET /a", "GET /b", "list:4", "src/routes.ts", "sum"]);
    expect(listHighlighted("src/routes.ts")).toEqual(
      ["0 1 * * *", "GET /a", "GET /b", "create:11", "create:9", "list:4", "src/routes.ts", "sum", "title"],
    );
    expect(listHighlighted("GET /c")).toEqual(["GET /c", "run:7", "src/jobs.ts", "title"]);
    // A cron job reached through two files.
    expect(listHighlighted("0 1 * * *")).toEqual(
      ["0 1 * * *", "create:11", "create:9", "list:4", "run:7", "src/jobs.ts", "src/routes.ts", "sum", "title"],
    );
  });

  it("highlights the lines of the path too, and nothing without a box of the graph", () => {
    const highlighted = getHighlightedIds(GRAPH, findId(GRAPH, "GET /c"));

    expect(highlighted).toContain(getBlastLinkId(findId(GRAPH, "title"), findId(GRAPH, "run:7")));
    expect(highlighted).toContain(getBlastLinkId(findId(GRAPH, "src/jobs.ts"), findId(GRAPH, "GET /c")));
    expect(highlighted).not.toContain(getBlastLinkId(findId(GRAPH, "src/jobs.ts"), findId(GRAPH, "GET /d")));
    expect(getHighlightedIds(GRAPH, null).size).toBe(0);
    expect(getHighlightedIds(GRAPH, "endpoint:GET /unknown").size).toBe(0);
  });
});

function checkOverlaps(first: IBlastRect, second: IBlastRect): boolean {
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}

/** Points along a line made of one cubic curve and, for a cron job, a straight end. */
function samplePoints(curve: string): [number, number][] {
  const numbers = curve.match(/-?[\d.]+/g)!.map(Number);
  const [startX, startY, firstX, firstY, secondX, secondY, endX, endY] = numbers as number[];
  const points: [number, number][] = [];

  for (let step = 0; step <= 100; step += 1) {
    const part = step / 100;
    const rest = 1 - part;
    const mix = (a: number, b: number, c: number, d: number) => {
      return rest ** 3 * a + 3 * rest ** 2 * part * b + 3 * rest * part ** 2 * c + part ** 3 * d;
    };
    points.push([mix(startX!, firstX!, secondX!, endX!), mix(startY!, firstY!, secondY!, endY!)]);
  }

  if (curve.includes(" H ")) {
    for (let x = endX!; x <= numbers[8]!; x += 2) {
      points.push([x, endY!]);
    }
  }

  return points;
}

describe("the layout", () => {
  const layout = layoutBlastGraph(GRAPH);
  const getRect = (text: string) => layout.rects.get(findId(GRAPH, text))!;
  const endpointRects = GRAPH.endpoints.map((box) => layout.rects.get(box.id)!);
  const cronRects = GRAPH.crons.map((box) => layout.rects.get(box.id)!);

  it("puts the four columns side by side, without overlapping boxes", () => {
    const columns = ["sum", "src/routes.ts", "GET /a", "0 1 * * *"].map((text) => getRect(text).x);
    const boxes = [...GRAPH.symbols, ...GRAPH.files, ...GRAPH.endpoints, ...GRAPH.crons].map((box) => {
      return layout.rects.get(box.id)!;
    });
    const overlaps = boxes.filter((box, index) => boxes.slice(index + 1).some((other) => checkOverlaps(box, other)));

    expect(columns).toEqual([...columns].sort((first, second) => first - second));
    expect(new Set(columns).size).toBe(4);
    expect(overlaps).toEqual([]);
  });

  it("gives every endpoint and cron job a row of its own", () => {
    const rows = [...endpointRects, ...cronRects].map((rect) => rect.y);

    expect(new Set(rows).size).toBe(7);
  });

  it("draws no line to a cron job through or behind an endpoint box, and none from an endpoint", () => {
    const cronLinks = layout.links.filter((link) => {
      return GRAPH.crons.some((cron) => GRAPH.files.some((file) => link.id === getBlastLinkId(file.id, cron.id)));
    });
    const crossings = cronLinks.flatMap((link) => {
      return samplePoints(link.curve).filter(([x, y]) => {
        return endpointRects.some((rect) => {
          return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
        });
      });
    });
    const starts = GRAPH.endpoints.flatMap((endpoint) => {
      return GRAPH.crons.map((cron) => getBlastLinkId(endpoint.id, cron.id));
    });

    // routes.ts has one cron job and jobs.ts two.
    expect(cronLinks).toHaveLength(3);
    expect(crossings).toEqual([]);
    expect(layout.links.filter((link) => starts.includes(link.id))).toEqual([]);
  });

  it("tells apart symbols of the same name in two files", () => {
    expect(getSymbolKey("src/a.ts", "go")).not.toBe(getSymbolKey("src/b.ts", "go"));
  });
});
