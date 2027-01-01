---
# The global fetch is replaced, so no real request is sent.
type: regex
target: {source: file, path: server/test/fetch-check-status.test.ts}
match: contains
---

vi\.stubGlobal\(\s*['"]fetch['"]|vi\.spyOn\(\s*(?:globalThis|global)\s*,\s*['"]fetch['"]
