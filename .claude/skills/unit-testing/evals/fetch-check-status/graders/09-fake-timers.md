---
# Fake timers are used and moved forward for the retry delay.
type: regex
target: {source: file, path: server/test/fetch-check-status.test.ts}
match: contains
---

vi\.useFakeTimers\([\s\S]*?vi\.(?:advanceTimers|runAllTimers|runOnlyPendingTimers)\w*\(
