/* TextBox — the box of a symbol, an endpoint or a cron job in the graph. */
"use client";

import { BLAST_BOX_CLASS, BLAST_FADED_CLASS } from "@/domains/blast/constants";
import type { IBlastBoxState, IBlastRect } from "@/domains/blast/types";

interface ITextBoxProps extends IBlastBoxState {
  id: string;
  text: string;
  rect: IBlastRect;
  border: string;
  tooltip: string;
  label: string;
}

export function TextBox({ id, text, rect, border, tooltip, label, isFaded, onHover, onFocus }: ITextBoxProps) {
  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={label}
      title={tooltip}
      onMouseEnter={() => onHover(id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onFocus(id)}
      onBlur={() => onFocus(null)}
      className={`${BLAST_BOX_CLASS} ${border} flex items-center px-4 ${isFaded(id) ? BLAST_FADED_CLASS : ""}`}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
    >
      <span className="mono truncate text-[13px] text-text-primary">{text}</span>
    </div>
  );
}
