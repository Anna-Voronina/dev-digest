---
# The function fails after three attempts.
type: llm
focus: {source: file, path: server/test/fetch-check-status.test.ts}
---

A test answers every attempt with a server error and checks that the function fails after exactly three requests.

PASS if the test checks both the error and the number of requests.
FAIL if one of the two isn't checked, or if the third attempt succeeds in the only such test.
