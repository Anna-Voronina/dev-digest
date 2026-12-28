import React from "react";
import { Icon } from "../icons";

/** `warn` is a note beside the content, `crit` is announced at once. */
const TONES = {
  warn: { role: "note", stripe: "border-l-warn", tile: "bg-warn-bg text-warn" },
  crit: { role: "alert", stripe: "border-l-crit", tile: "bg-crit-bg text-crit" },
} as const;

interface IAlertProps {
  tone: keyof typeof TONES;
  title: React.ReactNode;
  /** The text under the title. */
  children?: React.ReactNode;
  /** A button on the right. It goes below the text when there isn't room for both. */
  action?: React.ReactNode;
  /** More content below a line. */
  details?: React.ReactNode;
}

/** A card with a colored stripe and icon, for something the reader should not miss. */
export function Alert({ tone, title, children, action, details }: IAlertProps) {
  const { role, stripe, tile } = TONES[tone];

  return (
    <div
      role={role}
      className={`rounded-lg border border-l-[3px] border-border bg-bg-elevated text-[13px] leading-normal ${stripe}`}
    >
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-3">
          <div className={`grid size-8 shrink-0 place-items-center rounded-lg ${tile}`}>
            <Icon.AlertTriangle size={16} aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{title}</div>
            {children && <div className="text-text-secondary">{children}</div>}
          </div>
        </div>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
      {details && <div className="border-t border-border">{details}</div>}
    </div>
  );
}
