---
# Lower case, duplicates and the limit of three labels are all checked.
type: llm
focus: {source: file, path: server/test/suggest-labels.test.ts}
---

The tests check all three ways in which the labels are cleaned: they are changed to lower case, duplicates are removed, and at most three are kept.

PASS if each of the three is checked with an exact list of labels, in one test or in several.
FAIL if one of the three isn't checked.
