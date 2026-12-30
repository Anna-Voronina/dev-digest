import type { CSSProperties } from "react";

/** Co-located styles for the AgentEditor shell. */
export const s = {
  wrap: { flex: 1, display: "flex", flexDirection: "column", minWidth: 0 } satisfies CSSProperties,
  tabsBar: { marginTop: 14 } satisfies CSSProperties,
  body: { flex: 1, padding: 28 } satisfies CSSProperties,
  // A tab with a list fills the height, so the list takes what is free and scrolls inside.
  // Its footer brings the bottom padding.
  listWrap: { height: "100%" } satisfies CSSProperties,
  listBody: {
    flex: 1,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    padding: "28px 28px 0",
  } satisfies CSSProperties,
} as const;
