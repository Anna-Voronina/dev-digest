---
# The generated ID is matched loosely or by a pattern, or stubbed.
type: regex
target: {source: file, path: server/test/suggest-labels.test.ts}
match: contains
---

\bid:\s*expect\.(?:any|stringMatching)\(|\.id\)\s*\.(?:toMatch\(|toBeTypeOf\(|to\w*Equal\(expect\.)|typeof \w+\.id\b|randomUUID
