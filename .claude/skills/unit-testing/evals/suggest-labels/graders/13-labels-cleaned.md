---
# Lower case, duplicates and the limit of three labels are all checked.
type: llm
focus: {source: file, path: server/test/suggest-labels.test.ts}
---

The tests check all three ways in which the labels are cleaned: they are changed to lower case, duplicates are removed, and at most three are kept.

PASS if lower case and duplicates are checked with an exact list of labels, and the limit with an exact list or with the number of labels, in one test or in several. The source doesn't say which labels to keep, so the number is enough.
FAIL if one of the three isn't checked.
