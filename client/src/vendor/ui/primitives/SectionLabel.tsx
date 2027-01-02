import React from "react";
import { Icon, type IconName } from "../icons";

export function SectionLabel({
  children,
  icon,
  right,
  iconColor = "var(--text-muted)",
  hasButtonHeight,
}: {
  children?: React.ReactNode;
  icon?: IconName;
  iconColor?: string;
  right?: React.ReactNode;
  /** As high as a row with a small button, so that titles side by side line up. */
  hasButtonHeight?: boolean;
}) {
  const I = icon ? Icon[icon] : null;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        marginBottom: 14,
        // A small icon button is 28.5px high.
        minHeight: hasButtonHeight ? 29 : undefined,
      }}
    >
      {I && <I size={14} style={{ color: iconColor }} />}
      <span
        style={{
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: "0.07em",
          textTransform: "uppercase",
          color: "var(--text-muted)",
        }}
      >
        {children}
      </span>
      {right && <div style={{ marginLeft: "auto" }}>{right}</div>}
    </div>
  );
}
