import type { CSSProperties } from "react";
import type { Line } from "./helpers";

/** Co-located styles for the DiffViewer (extracted from inline styles). */
export const s = {
  list: { display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
  empty: { padding: "24px", fontSize: 14, color: "var(--text-muted)", textAlign: "center" } satisfies CSSProperties,
  fileCard: {
    border: "1px solid var(--border)",
    borderRadius: 7,
    overflow: "hidden",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
  fileHeader: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "10px 12px",
    cursor: "pointer",
    // Inwards, or the card's `overflow: hidden` cuts the focus ring off.
    outlineOffset: -2,
  } satisfies CSSProperties,
  fileIcon: { color: "var(--text-muted)", flexShrink: 0 } satisfies CSSProperties,
  filePath: {
    fontSize: 13,
    fontWeight: 500,
    // Only as wide as its text, so the dot stays next to it; the only item that shrinks.
    flex: "0 1 auto",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  } satisfies CSSProperties,
  fileDot: {
    width: 8,
    height: 8,
    borderRadius: "50%",
    background: "var(--crit)",
    flexShrink: 0,
  } satisfies CSSProperties,
  fileStat: { fontSize: 12, marginLeft: "auto", flexShrink: 0 } satisfies CSSProperties,
  addText: { color: "var(--code-add-text)" } satisfies CSSProperties,
  delText: { color: "var(--code-del-text)" } satisfies CSSProperties,
  fileBody: {
    borderTop: "1px solid var(--border)",
    padding: "8px 0",
    background: "var(--bg-surface)",
  } satisfies CSSProperties,
  noDiff: {
    padding: "14px 18px",
    fontSize: 13,
    color: "var(--text-muted)",
    textAlign: "center",
  } satisfies CSSProperties,
  hunk: {
    fontSize: 12,
    lineHeight: "20px",
    color: "var(--accent-text)",
    background: "var(--accent-bg)",
    padding: "0 14px",
  } satisfies CSSProperties,
  lineNo: {
    width: 44,
    textAlign: "right",
    padding: "0 10px 0 0",
    color: "var(--text-muted)",
    userSelect: "none",
    flexShrink: 0,
  } satisfies CSSProperties,
  lineText: {
    flex: 1,
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    color: "var(--text-primary)",
    paddingRight: 12,
  } satisfies CSSProperties,
  // Never shrinks or wraps, so long code wraps before it instead of running under it.
  lineMark: {
    display: "inline-flex",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 4,
    flexShrink: 0,
    whiteSpace: "nowrap",
    marginRight: 12,
    padding: "0 6px",
    border: "1px solid",
    borderRadius: 5,
    fontSize: 11,
    fontWeight: 600,
    lineHeight: "18px",
  } satisfies CSSProperties,
} as const;

/** The card of a jump's file has an accent border for a moment. */
export function fileCardFor(isMarked: boolean): CSSProperties {
  // The whole `border`, because React warns when a `borderColor` next to it is removed again.
  if (isMarked) {
    return { ...s.fileCard, border: "1px solid var(--accent)" };
  }

  return s.fileCard;
}

/** Chevron rotates 90deg when the file card is open. */
export function chevronFor(open: boolean): CSSProperties {
  return {
    color: "var(--text-muted)",
    flexShrink: 0,
    transform: open ? "rotate(90deg)" : "none",
    transition: "transform .12s",
  };
}

/**
 * Row background per line kind (add/del tinted, others transparent), with a left bar on a marked line
 * and a frame on the line of a jump.
 */
export function lineRowFor(kind: Line["kind"], markColor?: string, isJumpTarget?: boolean): CSSProperties {
  const background = kind === "add" ? "var(--code-add)" : kind === "del" ? "var(--code-del)" : "transparent";
  const row: CSSProperties = { display: "flex", alignItems: "stretch", fontSize: 13, lineHeight: "20px", background };

  // An outline takes no space either.
  if (isJumpTarget) {
    row.outline = "2px solid var(--accent)";
    row.outlineOffset = -2;
  }

  // An inset shadow takes no space, so the gutter and the code don't move.
  if (markColor) {
    return { ...row, boxShadow: `inset 3px 0 0 ${markColor}` };
  }

  return row;
}

/** Gutter sign colour per line kind. */
export function lineSignFor(kind: Line["kind"]): CSSProperties {
  return {
    width: 14,
    textAlign: "center",
    color: kind === "add" ? "var(--code-add-text)" : kind === "del" ? "var(--code-del-text)" : "var(--text-muted)",
    flexShrink: 0,
  };
}
