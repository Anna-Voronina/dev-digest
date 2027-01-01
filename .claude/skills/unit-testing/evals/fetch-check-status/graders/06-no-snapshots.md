---
# No snapshot assertions.
type: regex
target: {source: file, path: server/test/fetch-check-status.test.ts}
match: not_contains
---

toMatch(?:Inline)?Snapshot
