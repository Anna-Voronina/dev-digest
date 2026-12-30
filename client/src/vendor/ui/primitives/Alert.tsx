import React from "react";
import { Icon } from "../icons";

/** `info` and `warning` are notes beside the content, `error` is announced at once. */
const VARIANTS = {
  info: { role: "note", stripe: "border-l-accent", tile: "bg-accent-bg text-accent-text", color: "text-accent", icon: "Info" },
  warning: { role: "note", stripe: "border-l-warn", tile: "bg-warn-bg text-warn", color: "text-warn", icon: "AlertTriangle" },
  error: { role: "alert", stripe: "border-l-crit", tile: "bg-crit-bg text-crit", color: "text-crit", icon: "AlertTriangle" },
} as const;

interface IAlertProps {
  variant: keyof typeof VARIANTS;
  /** Without a title the alert is compact: a small icon next to a sentence or two. */
  title?: React.ReactNode;
  /** The text under the title, or the whole text of a compact alert. */
  children?: React.ReactNode;
  /** A button on the right. It goes below the text when there isn't room for both. */
  action?: React.ReactNode;
  /** More content below a line. */
  details?: React.ReactNode;
}

/** A card with a colored stripe and icon, for something the reader should not miss. */
export function Alert({ variant, title, children, action, details }: IAlertProps) {
  const { role, stripe, tile, color, icon } = VARIANTS[variant];
  const VariantIcon = Icon[icon];
  const isCompact = !title;

  return (
    <div
      role={role}
      className={`rounded-lg border border-l-[3px] border-border bg-bg-elevated text-[13px] leading-normal ${stripe}`}
    >
      <div className={`flex flex-wrap items-center gap-3 ${isCompact ? "px-3 py-2" : "px-4 py-3"}`}>
        <div className={`flex min-w-0 flex-[1_1_18rem] ${isCompact ? "items-start gap-2.5" : "items-center gap-3"}`}>
          {isCompact ? (
            // As high as one line of the text, so it stays next to the first one.
            <span className={`flex h-[1lh] shrink-0 items-center ${color}`}>
              <VariantIcon size={14} aria-hidden />
            </span>
          ) : (
            <div className={`grid size-8 shrink-0 place-items-center rounded-lg ${tile}`}>
              <VariantIcon size={16} aria-hidden />
            </div>
          )}
          <div className="min-w-0 flex-1">
            {isCompact ? (
              children
            ) : (
              <>
                <div className="text-sm font-semibold">{title}</div>
                {children && <div className="text-text-secondary">{children}</div>}
              </>
            )}
          </div>
        </div>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
      {details && <div className="border-t border-border">{details}</div>}
    </div>
  );
}
