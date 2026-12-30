/* BlastTotals — the card's top line: how many symbols changed, and what they reach. */
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@devdigest/ui";
import type { BlastRadiusResponse } from "@devdigest/shared";
import { BLAST_KIND_TEXT_CLASSES } from "@/domains/blast/constants";

type TotalKind = keyof BlastRadiusResponse["totals"];

const TOTAL_ICONS: Record<TotalKind, IconName> = {
  symbols: "Code",
  callers: "CornerDownRight",
  endpoints: "Globe",
  crons: "Clock",
};

const TOTAL_KINDS: TotalKind[] = ["symbols", "callers", "endpoints", "crons"];

interface IBlastTotalsProps {
  totals: BlastRadiusResponse["totals"];
  /** Leaves out the counts of what was reached. */
  hasOnlySymbols: boolean;
}

export function BlastTotals({ totals, hasOnlySymbols }: IBlastTotalsProps) {
  const t = useTranslations("blast");
  const kinds: TotalKind[] = hasOnlySymbols ? ["symbols"] : TOTAL_KINDS;

  return (
    <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1.5 p-0 text-[13px] text-text-primary">
      {kinds.map((kind) => {
        const TotalIcon = Icon[TOTAL_ICONS[kind]];

        return (
          <li key={kind} className="flex items-center gap-1.5">
            <TotalIcon aria-hidden="true" size={14} className={`shrink-0 ${BLAST_KIND_TEXT_CLASSES[kind]}`} />
            <span className="tnum">{t(`stat.${kind}`, { count: totals[kind] })}</span>
          </li>
        );
      })}
    </ul>
  );
}
