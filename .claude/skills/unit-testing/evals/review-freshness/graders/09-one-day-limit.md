---
# The 1-day limit is checked exactly at it and 1 ms before it.
type: llm
focus: {source: file, path: server/test/review-freshness.test.ts}
---

One test checks the age exactly at the limit of 1 day and expects 'aging'. Another test checks an age just below it, 1 ms less, and expects 'fresh'.

PASS if both are there. They can be rows of one `it.each` table, and the ages can be calculated from constants.
FAIL if one of the two is missing, or if the value below the limit is further away than 1 ms.
