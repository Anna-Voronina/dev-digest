---
# The test never reads the real time or a random value.
type: regex
target: {source: file, path: server/test/review-freshness.test.ts}
match: not_contains
---

Date\.now\(\)|new Date\(\)|Math\.random\(
