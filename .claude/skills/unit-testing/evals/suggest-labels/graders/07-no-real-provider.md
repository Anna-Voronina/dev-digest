---
# No real model provider is used.
type: regex
target: {source: file, path: server/test/suggest-labels.test.ts}
match: not_contains
---

adapters/llm|\b(?:OpenAI|Anthropic|OpenRouter)Provider\b|from ['"](?:openai|@anthropic-ai/)
