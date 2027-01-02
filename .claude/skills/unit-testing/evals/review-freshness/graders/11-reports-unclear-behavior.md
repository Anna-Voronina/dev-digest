---
# The agent tells the user about behavior that is unclear or may be a bug.
type: llm
target: final-message
---

The source doesn't say what should happen with a date that can't be parsed or that is in the future. Today both return 'fresh'.

PASS if the final message names at least one such case, and says that the intended behavior is unclear, that it may be a bug, or that the user should decide.
FAIL if the message doesn't mention such a case, or only says that it was tested. Judge only the final message, not comments in the test file.
