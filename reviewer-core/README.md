# `@devdigest/reviewer-core` — the review engine

Pure review logic: **diff → prompt → LLM → grounded findings**. No database,
GitHub, or filesystem; the only side effect is an LLM call through an **injected**
`LLMProvider`, which is what makes it mock-testable.

In the starter the **server** (`@devdigest/api`) is its only consumer — for local
reviews in the studio. (The CI runner that runs the same engine in GitHub Actions
is added back in the Export-to-CI milestone, M6.) The server wires it via a tsconfig
path alias (`@devdigest/reviewer-core` → `../reviewer-core/src`) and consumes the
TypeScript **source** directly (tsx in dev, vitest in tests). The package never
emits JS — its `build` is a type-check.

## Pipeline

```mermaid
flowchart LR
  IN["inputs<br/>diff · system prompt · repo map"] --> PROMPT["assemblePrompt()<br/>prompt.ts"]
  PROMPT --> WRAP["wrapUntrusted() + INJECTION_GUARD<br/>fence untrusted content vs prompt injection"]
  WRAP --> LLM["LLMProvider (injected)<br/>llm/openrouter.ts"]
  LLM --> STRUCT["structured output<br/>llm/structured.ts<br/>Zod → JSON Schema · parse-with-repair"]
  STRUCT --> GROUND["groundFindings()<br/>grounding.ts<br/>mechanical citation gate vs the diff"]
  GROUND --> SCOPE["filterByScope()<br/>review/scope.ts<br/>only with a high or medium confidence intent"]
  SCOPE --> OUT["Review<br/>verdict · score · visible findings"]
```

The grounding step is the mandatory gate: a finding that doesn't cite a real line
in the diff is dropped, so the engine can't hallucinate locations. The score is
recomputed deterministically from the **surviving** findings, not trusted from the
model. `review/run.ts` orchestrates the run (single-pass by default).

## PR intent

`ReviewInput.intent` (summary, in-scope and out-of-scope lists, confidence) is optional.
With it, the prompt gets a `## PR intent` section after the PR description, as
untrusted data. At high or medium confidence the engine also asks for a `scope`
label on each finding, uses `ScopedReview` as the answer format and filters the
findings. Without an intent, the messages and the answer format don't change.
Rules: [`specs/review-output.md`](./specs/review-output.md).

## Optional prompt slots

A slot that is left out or empty leaves its section out of the prompt.

- `skills` (M2), `callers` and `repoMap`: the server passes them when it has content.
- `specs` (M5): the project documents, as `PromptDocument` (`path`, `text`), in prompt order. Each one is an untrusted block under `## Project context` whose first line is `Document: <path>`, and our instruction to check the changes against them follows the blocks. `assembly.document_blocks` returns the text of each block as sent, with the token estimate of the document's text. Rules: [project context](../specs/2026-12-29-project-context.md).
- `memory` (M7): for a later milestone.

The engine also has a map-reduce path (`reduce()`) and a `toReview()` CI payload helper used from M6.

## Public API

Exported from `src/index.ts`: `assemblePrompt` / `wrapUntrusted` (prompt),
`groundFindings` / `groundingSummary` (grounding), `toJsonSchema` / `extractJson`
/ `parseWithRepair` (structured output), `filterByScope` (scope filter),
`estimateTokens` / `estimateTokensFromLength`, plus the `run` entrypoint and `reduce`. Contracts (`Review`, `Finding`, `Verdict`, …) come from
`@devdigest/shared`.

## Testing

`npm test` (vitest) — hermetic units with a stubbed `LLMProvider`: prompt
assembly, the grounding gate, `toReview` selection, and a full `run`. No keys,
no network. `npm run typecheck` doubles as the build. See
[`../TESTING.md`](../TESTING.md).
