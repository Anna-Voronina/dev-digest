---
# The comments in the tests describe the expected behavior, not the matcher.
type: llm
focus: {source: file, path: server/test/fetch-check-status.test.ts}
---

The tests have comments that say what the code under test should do, in terms of its behavior. Judge only what the comments say. Where they are placed doesn't matter, and not every test needs one.

PASS if most of the comments describe the behavior, even when they are short or mention a concrete value.
FAIL if the tests have no such comments, or if the comments only repeat the matcher, such as "expect status to be success".
