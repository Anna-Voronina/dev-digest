---
# A 4xx answer isn't retried.
type: llm
focus: {source: file, path: server/test/fetch-check-status.test.ts}
---

A test answers the first request with a 4xx status and checks that the function fails after one request.

PASS if the test checks both the error and that there was only one request.
FAIL if one of the two isn't checked.
