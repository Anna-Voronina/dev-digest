---
# No snapshot assertions.
type: regex
target: {source: file, path: server/test/review-freshness.test.ts}
match: not_contains
---

toMatch(?:Inline)?Snapshot
