---
# The first retry is checked 1 ms before its delay and exactly at it.
type: llm
focus: {source: file, path: server/test/fetch-check-status.test.ts}
---

A test checks when the first retry starts: after 499 ms there is still one request, and at 500 ms there are two.

PASS if the number of requests is checked at both moments. The times can be calculated from constants.
FAIL if the test only moves the time past the delay and checks the result.
