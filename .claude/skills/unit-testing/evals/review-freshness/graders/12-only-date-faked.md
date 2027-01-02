---
# Only the date is faked, because the code has no timers.
type: regex
target: {source: file, path: server/test/review-freshness.test.ts}
match: not_contains
---

vi\.useFakeTimers\((?!\s*\{[^}]*\btoFake:\s*\[\s*['"]Date['"]\s*,?\s*\])
