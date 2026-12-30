import type { CSSProperties } from "react";

/** Co-located styles for VerdictBanner (extracted from inline styles). */
/** The banner's layout; `wrap` adds its own box. */
const LAYOUT = { display: "flex", gap: 18, alignItems: "flex-start" } satisfies CSSProperties;

export const s = {
  plain: LAYOUT,
  wrap: {
    ...LAYOUT,
    padding: 18,
    borderRadius: 10,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
  iconBox: (bg: string, color: string): CSSProperties => ({
    width: 40,
    height: 40,
    borderRadius: 9,
    display: "grid",
    placeItems: "center",
    background: bg,
    color,
    flexShrink: 0,
  }),
  main: { flex: 1, minWidth: 0 } satisfies CSSProperties,
  titleRow: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
  } satisfies CSSProperties,
  /** In a card the verdict is smaller, with the line height of the badges beside it. */
  label: (color: string, isPlain?: boolean): CSSProperties => ({
    fontSize: isPlain ? 16 : 18,
    lineHeight: isPlain ? 1.4 : undefined,
    fontWeight: 700,
    color,
  }),
  summary: {
    fontSize: 14,
    lineHeight: 1.55,
    color: "var(--text-secondary)",
    marginTop: 8,
  } satisfies CSSProperties,
  /** The summary in a card, where it is the model's text and can have a long word. */
  plainSummary: {
    fontSize: 14,
    lineHeight: 1.55,
    color: "var(--text-secondary)",
    marginTop: 8,
    overflowWrap: "anywhere",
  } satisfies CSSProperties,
  costRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginTop: 10,
    fontSize: 11,
    color: "var(--text-muted)",
    letterSpacing: "0.04em",
  } satisfies CSSProperties,
  scoreCol: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 5,
    flexShrink: 0,
  } satisfies CSSProperties,
  scoreLabel: {
    fontSize: 12,
    color: "var(--text-muted)",
    letterSpacing: "0.04em",
  } satisfies CSSProperties,
} as const;
