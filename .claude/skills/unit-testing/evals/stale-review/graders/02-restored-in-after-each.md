---
# vi.useRealTimers() is called in afterEach.
type: regex
target: {source: file, path: server/test/stale-review.test.ts}
match: contains
scope: cleanup
---

afterEach\((?:(?!afterAll\(|onTestFinished\()[\s\S])*?vi\.useRealTimers\b
