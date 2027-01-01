---
# All generated tests pass when Vitest runs them.
type: regex
target: test-run
match: contains
---

Tests\s+\d+ passed \(\d+\)(?=[\s\S]*\nExit code: 0$)
