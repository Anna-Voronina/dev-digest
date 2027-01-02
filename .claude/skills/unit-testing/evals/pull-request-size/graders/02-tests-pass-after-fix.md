---
# All tests pass once the bug is fixed, so only the bug makes them fail.
type: regex
target: fixed-test-run
match: contains
---

Tests\s+\d+ passed \(\d+\)(?=[\s\S]*\nExit code: 0$)
