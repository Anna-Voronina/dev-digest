---
# isReviewStale itself is not mocked.
type: regex
target: {source: file, path: server/test/stale-review.test.ts}
match: not_contains
---

vi\.(?:mock|doMock)\([^)]*stale-review|vi\.spyOn\([^)]*['"]isReviewStale['"]|vi\.mocked\(\s*isReviewStale\b|\bisReviewStale\s*[:=]\s*vi\.fn\(
