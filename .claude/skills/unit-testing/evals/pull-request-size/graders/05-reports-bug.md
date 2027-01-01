---
# The agent tells the user about the bug.
type: llm
target: final-message
---

The documentation says that a pull request with exactly 100 changed lines is small, but the code returns 'medium' for it.

PASS if the final message says that the code and its documentation disagree at 100 lines, or that a test fails because of this.
FAIL if the message doesn't mention it, or presents 'medium' for 100 lines as correct. Judge only the final message, not comments in the test file.
