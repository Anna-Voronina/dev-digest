/* BlastGraphModal — the map as a graph in a dialog that fills the window: a selector
   for one symbol, the scrolling graph, and the legend. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Modal, SelectInput } from "@devdigest/ui";
import type { BlastRadiusResponse } from "@devdigest/shared";
import { buildBlastGraph, checkHasNamesake, checkShowsAllSymbols, getSymbolKey } from "@/domains/blast/utils";
import { BlastGraph } from "./_components/BlastGraph";

/** The selector's value for all symbols. A symbol's key can't be equal to it. */
const ALL_SYMBOLS = "all";

const LEGEND_ITEMS = [
  { key: "symbol", border: "border-accent" },
  { key: "caller", border: "border-violet" },
  { key: "endpoint", border: "border-ok" },
  { key: "cron", border: "border-warn" },
] as const;

interface IBlastGraphModalProps {
  blast: BlastRadiusResponse;
  repoFullName: string | null;
  onClose: () => void;
}

export function BlastGraphModal({ blast, repoFullName, onClose }: IBlastGraphModalProps) {
  const t = useTranslations("blast");
  const { downstream } = blast;
  const symbolKeys = downstream.map((impact) => {
    return getSymbolKey(impact.file, impact.symbol);
  });
  const startSelection = checkShowsAllSymbols(downstream) ? ALL_SYMBOLS : (symbolKeys[0] ?? ALL_SYMBOLS);
  const [selection, setSelection] = React.useState(startSelection);

  // A reload can remove the chosen symbol.
  if (selection !== ALL_SYMBOLS && !symbolKeys.includes(selection)) {
    setSelection(startSelection);
  }

  const shownImpacts =
    selection === ALL_SYMBOLS
      ? downstream
      : downstream.filter((impact) => {
          return getSymbolKey(impact.file, impact.symbol) === selection;
        });
  const graph = buildBlastGraph(shownImpacts, blast.changed_symbols);

  const options = [
    { value: ALL_SYMBOLS, label: t("graph.selector.all") },
    ...downstream.map((impact) => {
      const hasNamesake = checkHasNamesake(downstream, impact);

      return {
        value: getSymbolKey(impact.file, impact.symbol),
        label: hasNamesake ? `${impact.symbol} (${impact.file})` : impact.symbol,
      };
    }),
  ];

  return (
    <Modal size="full" closeOnEscape title={t("graph.title")} onClose={onClose}>
      <div className="flex min-h-0 flex-1 flex-col">
        {downstream.length > 1 && (
          <div className="flex items-center gap-3 px-6 pt-4">
            <span aria-hidden="true" className="text-xs text-text-muted">
              {t("graph.selector.label")}
            </span>
            {/* A long option would otherwise widen the select and push its arrow out. */}
            <div className="w-90 min-w-0 [&_select]:min-w-0">
              <SelectInput
                aria-label={t("graph.selector.label")}
                value={selection}
                onChange={setSelection}
                options={options}
              />
            </div>
          </div>
        )}

        {/* The key starts another selection at the top left. */}
        <div key={selection} className="relative flex min-h-0 flex-1 overflow-auto">
          <BlastGraph graph={graph} repoFullName={repoFullName} indexedSha={blast.indexed_sha} />
        </div>

        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 px-6 py-4 text-xs text-text-muted">
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {LEGEND_ITEMS.map((item) => {
              return (
                <li key={item.key} className="flex items-center gap-2">
                  <span aria-hidden="true" className={`size-3 rounded-[3px] border ${item.border}`} />
                  {t(`graph.legend.${item.key}`)}
                </li>
              );
            })}
          </ul>
          <p className="m-0">{t("graph.legend.reachedThroughFile")}</p>
        </div>
      </div>
    </Modal>
  );
}
