---
# The test never really waits.
type: regex
target: {source: file, path: server/test/fetch-check-status.test.ts}
match: not_contains
---

new Promise\b[^;]{0,80}setTimeout|from ['"](?:node:)?timers/promises['"]
