---
# The request to the model is checked for the title or the diff.
type: llm
focus: {source: file, path: server/test/suggest-labels.test.ts}
---

A test checks that the request sent to the model contains the title or the diff of the pull request.

PASS if it looks for the title or the diff in the request, or compares the messages that contain them.
FAIL if no test looks at the content of the request. Checking only how often the model was called isn't enough.
