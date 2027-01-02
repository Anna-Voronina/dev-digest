---
# No snapshot assertions.
type: regex
target: {source: file, path: server/test/suggest-labels.test.ts}
match: not_contains
---

toMatch(?:Inline)?Snapshot
