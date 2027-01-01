---
# The current time is set to a fixed date.
type: regex
target: {source: file, path: server/test/review-freshness.test.ts}
match: contains
---

vi\.setSystemTime\((?!\s*(?:Date\.now\(|new Date\(\s*\)))|vi\.useFakeTimers\(\{[^}]*\bnow\s*(?:[,}]|:(?!\s*(?:Date\.now\(|new Date\(\s*\))))
