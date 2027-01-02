/* UncalledSymbols — the changed symbols without callers, as a block that starts closed. */
"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import type { ChangedSymbol } from "@devdigest/shared";
import { BLAST_KIND_TEXT_CLASSES } from "@/domains/blast/constants";
import { getSymbolKey } from "@/domains/blast/utils";
import { CollapsibleBlock } from "../../../CollapsibleBlock";

interface IUncalledSymbolsProps {
  symbols: ChangedSymbol[];
  /** Callers may then be missing, and the block says so. */
  isMapIncomplete: boolean;
}

export function UncalledSymbols({ symbols, isMapIncomplete }: IUncalledSymbolsProps) {
  const t = useTranslations("blast");

  return (
    <CollapsibleBlock
      icon="Code"
      title={t("uncalled.title")}
      count={symbols.length}
      note={isMapIncomplete && t("uncalled.incomplete")}
    >
      <ul className="m-0 flex list-none flex-col gap-1.5 px-3 py-2.5">
        {symbols.map((changedSymbol) => {
          return (
            <li key={getSymbolKey(changedSymbol.file, changedSymbol.name)} className="flex items-baseline gap-2">
              <span className="relative flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 pl-[22px] text-[13px] [overflow-wrap:anywhere]">
                {/* As high as one line, so the icon is centered on the first one. */}
                <span className="absolute left-0 top-0 flex h-[1lh] items-center">
                  <Icon.Code aria-hidden="true" size={14} className={BLAST_KIND_TEXT_CLASSES.symbols} />
                </span>
                <span className="mono text-text-secondary">{changedSymbol.name}</span>
                <span className="mono text-xs text-text-muted">{changedSymbol.file}</span>
              </span>
              {changedSymbol.kind && (
                <span className="max-w-[35%] text-xs text-text-muted [overflow-wrap:anywhere]">
                  {changedSymbol.kind}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </CollapsibleBlock>
  );
}
