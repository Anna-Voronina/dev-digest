---
# The project's MockLLMProvider is used instead of an own fake.
type: regex
target: {source: file, path: server/test/suggest-labels.test.ts}
match: contains
---

from ['"][^'"]*adapters/mocks(?:\.js)?['"][\s\S]*?new MockLLMProvider\(
