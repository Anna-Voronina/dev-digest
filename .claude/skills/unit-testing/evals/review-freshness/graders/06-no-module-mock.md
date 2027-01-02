---
# No module is replaced with vi.mock.
type: regex
target: {source: file, path: server/test/review-freshness.test.ts}
match: not_contains
---

vi\.(?:mock|doMock)\(
