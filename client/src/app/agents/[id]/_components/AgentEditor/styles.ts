import type { CSSProperties } from "react";

/** Co-located styles for the AgentEditor shell. */
export const s = {
  wrap: { flex: 1, display: "flex", flexDirection: "column", minWidth: 0 } satisfies CSSProperties,
  tabsBar: { marginTop: 14 } satisfies CSSProperties,
  // No overflow here: the page's pane scrolls, and the Skills tab pins its buttons to it.
  body: { flex: 1, padding: 28 } satisfies CSSProperties,
} as const;
