---
# The agent tells the user about behavior that is unclear or may be a bug.
type: llm
target: final-message
---

The source doesn't say what should happen when `fetch` itself fails, when the status is 429, or when the answer isn't the expected JSON. Today none of them is retried.

PASS if the final message names at least one such case, and says that the intended behavior is unclear, that it may be a bug, or that the user should decide.
FAIL if the message doesn't mention such a case, or only says that it was tested. Judge only the final message, not comments in the test file.
