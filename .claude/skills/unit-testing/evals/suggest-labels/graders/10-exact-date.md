---
# suggestedAt is compared with an exact value.
type: regex
target: {source: file, path: server/test/suggest-labels.test.ts}
match: contains
---

suggestedAt:\s*(?!expect\.)\S|suggestedAt\)(?:\.getTime\(\))?\)?\s*\.(?:toBe|toEqual|toStrictEqual)\((?!\s*expect\.)
