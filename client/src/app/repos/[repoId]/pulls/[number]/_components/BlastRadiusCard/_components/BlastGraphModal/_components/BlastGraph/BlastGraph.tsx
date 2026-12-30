/* BlastGraph — the column headings, the boxes at their calculated positions, and one
   SVG layer of lines behind them. Pointing at a box, or focusing it, keeps its path at
   full strength and fades everything else; nothing moves. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { BLAST_GRAPH_SIZES, BLAST_KIND_TEXT_CLASSES } from "@/domains/blast/constants";
import type { BlastColumnKind, IBlastBoxState, IBlastGraph } from "@/domains/blast/types";
import { getHighlightedIds, layoutBlastGraph, listConnectedNames } from "@/domains/blast/utils";
import { FileBox } from "../FileBox";
import { TextBox } from "../TextBox";

const COLUMNS: BlastColumnKind[] = ["symbols", "callers", "endpoints", "crons"];

interface IBlastGraphProps {
  graph: IBlastGraph;
  repoFullName: string | null;
  /** The commit the lines belong to; without it nothing is a link. */
  indexedSha: string | null;
}

export function BlastGraph({ graph, repoFullName, indexedSha }: IBlastGraphProps) {
  const t = useTranslations("blast");
  const [hoveredId, setHoveredId] = React.useState<string | null>(null);
  const [focusedId, setFocusedId] = React.useState<string | null>(null);

  // Both depend only on the graph, so pointing at a box doesn't calculate them again.
  const layout = React.useMemo(() => {
    return layoutBlastGraph(graph);
  }, [graph]);
  const connectedNames = React.useMemo(() => {
    const labelledBoxes = [...graph.symbols, ...graph.endpoints, ...graph.crons];

    return new Map(
      labelledBoxes.map((box) => {
        return [box.id, listConnectedNames(graph, box.id).join(", ")];
      }),
    );
  }, [graph]);
  const highlightedIds = getHighlightedIds(graph, hoveredId ?? focusedId);
  const isHighlighting = highlightedIds.size > 0;
  const { columnWidths, columnGap } = BLAST_GRAPH_SIZES;

  const callerCount = graph.files.reduce((total, fileBox) => {
    return total + fileBox.callers.length;
  }, 0);
  const counts: Record<BlastColumnKind, number> = {
    symbols: graph.symbols.length,
    callers: callerCount,
    endpoints: graph.endpoints.length,
    crons: graph.crons.length,
  };

  const boxState: IBlastBoxState = {
    isFaded: (boxId) => {
      return isHighlighting && !highlightedIds.has(boxId);
    },
    onHover: setHoveredId,
    onFocus: setFocusedId,
  };

  const targets = [
    ...graph.endpoints.map((target) => {
      return { ...target, kind: "endpoint" as const, border: "border-ok" };
    }),
    ...graph.crons.map((target) => {
      return { ...target, kind: "cron" as const, border: "border-warn" };
    }),
  ];

  return (
    // Auto margins center a small graph, and a large one can still be scrolled to its start.
    <div className="m-auto shrink-0 px-6 pb-4">
      <div className="sticky top-0 z-10 flex items-start bg-bg-elevated pb-3 pt-4" style={{ gap: columnGap }}>
        {COLUMNS.map((kind) => {
          return (
            <div key={kind} style={{ width: columnWidths[kind] }}>
              <h3 className={`m-0 text-xs font-medium uppercase tracking-wider ${BLAST_KIND_TEXT_CLASSES[kind]}`}>
                {t(`stat.${kind}`, { count: counts[kind] })}
              </h3>
              {counts[kind] === 0 && <p className="m-0 mt-2 text-xs text-text-muted">{t("graph.noneFound")}</p>}
            </div>
          );
        })}
      </div>

      {/* A click must not leave a box focused, or its path would stay highlighted. */}
      <div
        role="group"
        aria-label={t("graph.ariaLabel")}
        onMouseDown={(event) => event.preventDefault()}
        className="relative"
        style={{ width: layout.width, height: layout.height }}
      >
        <svg aria-hidden="true" width={layout.width} height={layout.height} className="absolute inset-0" fill="none">
          {layout.links.map((link) => {
            const isHighlighted = highlightedIds.has(link.id);
            const fadedOpacity = isHighlighting ? 0.12 : 0.6;

            return (
              <path
                key={link.id}
                d={link.curve}
                stroke={isHighlighted ? "var(--accent)" : "var(--text-muted)"}
                strokeWidth={isHighlighted ? 1.75 : 1.25}
                strokeOpacity={isHighlighted ? 1 : fadedOpacity}
                className="transition-[stroke,stroke-opacity] duration-150"
              />
            );
          })}
        </svg>

        {graph.symbols.map((symbol) => {
          return (
            <TextBox
              {...boxState}
              key={symbol.id}
              id={symbol.id}
              text={symbol.name}
              rect={layout.rects.get(symbol.id)!}
              border="border-accent font-semibold"
              tooltip={t("graph.box.symbolTooltip", { name: symbol.name, kind: symbol.kind, file: symbol.file })}
              label={t("graph.box.symbol", {
                name: symbol.name,
                connected: connectedNames.get(symbol.id)!,
              })}
            />
          );
        })}

        {graph.files.map((fileBox) => {
          return (
            <FileBox
              {...boxState}
              key={fileBox.id}
              fileBox={fileBox}
              rects={layout.rects}
              repoFullName={repoFullName}
              indexedSha={indexedSha}
            />
          );
        })}

        {targets.map((target) => {
          return (
            <TextBox
              {...boxState}
              key={target.id}
              id={target.id}
              text={target.text}
              rect={layout.rects.get(target.id)!}
              border={target.border}
              tooltip={target.text}
              label={t(`graph.box.${target.kind}`, {
                name: target.text,
                connected: connectedNames.get(target.id)!,
              })}
            />
          );
        })}
      </div>
    </div>
  );
}
