---
# The timers are restored in afterEach, afterAll or onTestFinished, not at the end of a test.
type: regex
target: {source: file, path: server/test/fetch-check-status.test.ts}
match: contains
scope: cleanup
---

vi\.useRealTimers\b
