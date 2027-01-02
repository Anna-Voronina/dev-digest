# evals/ — Engineering Insights

- Read before working in this module; entries are high-confidence guidance.
- Append-only via `.claude/skills/engineering-insights` — add entries at the end of the matching section; never edit or delete existing lines.

## What Works
<!-- - **YYYY-MM-DD** — <approach that proved itself> → <when to use it>. Evidence: `path/file.ts` (`symbol`). -->

## What Doesn't Work
<!-- - **YYYY-MM-DD** — <dead end or antipattern> → <what to do instead>. Evidence: `path/file.ts` (`symbol`). -->
- **2027-01-02** — A workflow case expects a file to be read, but its prompt describes the problem only vaguely → the model names the right files and stops without opening them → describe a real problem that the expected file covers, and don't name the file. Evidence: `workflow/review-workflow.cases.ts` (the `INSIGHTS` case).
- **2027-01-02** — Choosing what a workflow case expects from only three runs → for a new endpoint, `.claude/agents/README.md` was read in 3 of 3 runs and then in 1 of 3, and the `onion-architecture` skill was opened in 0 of 3 and then in 2 of 3, because several routes through the guides are correct → expect only the step that every correct route shares, here `server/AGENTS.md`, and compare at least six runs. Evidence: `workflow/review-workflow.cases.ts` (the new-endpoint case).
- **2027-01-02** — Running `eval:repeat` and `eval:benchmark` at the same time, even in two terminals → each one counts every record added to `results/records.jsonl` after its own start, so the benchmark of `unit-testing` showed an 84% pass rate with the skill instead of 96% → check that no other eval is running before you start one. Evidence: `src/records/stats.ts` (`loadRecords`).
- **2027-01-02** — Taking good skill cases as proof that sessions use the skill → these cases and the benchmark always put the skill in the prompt: `unit-testing` passed 24 of 25 runs there, but a normal session opened it in only 1 of 6, and in 3 of 6 after a line in the root `AGENTS.md` → add an `activation` pair for each skill that sessions should open by themselves. Evidence: `src/tasks.ts` (`skillTask`), `workflow/review-workflow.cases.ts` (the `unit-testing` pair).

## Codebase Patterns
<!-- - **YYYY-MM-DD** — <convention or design decision not visible from one file>. Evidence: `path/file.ts` (`symbol`). -->
- **2027-01-02** — A skill case fails on one practice → before changing the skill or the threshold, check whether the practice asks for more than the skill does. `suggest-labels` wanted an exact list for a limit that the source leaves open, while the skill says not to assert unclear behavior. The same check also exists in `.claude/skills/unit-testing/evals/`, so change both. Evidence: `skills/unit-testing/unit-testing.cases.ts` (`cases`).

## Tool & Library Notes
<!-- - **YYYY-MM-DD** — <dependency quirk, version gotcha, surprising default> → <how to handle it>. -->
- **2027-01-02** — A trace lists `Bash` or `Edit` although the evals block them → the trace counts attempted calls, also the refused ones → look at the tool result in the session log in `~/.claude/projects/` before you suspect the sandbox. Evidence: `src/runtime/run-claude.ts` (`runClaude`).

## Recurring Errors & Fixes
<!-- - **YYYY-MM-DD** — <symptom> → cause: <cause> → fix: <fix>. Evidence: `path/file.ts` (`symbol`). -->
- **2027-01-02** — The unit tests fail with "OPENROUTER_API_KEY is not set" → cause: `EVAL_BACKEND=openrouter` is set, and the sandbox tests build the session settings → fix: run them with `EVAL_BACKEND=subscription`, as the `changes` job does. Evidence: `src/runtime/env.ts` (`subscriptionEnv`).

## Session Notes
<!-- ### YYYY-MM-DD, then one bullet per point the session accomplished or decided. -->

## Open Questions
<!-- - **YYYY-MM-DD** — <unresolved question> — <where to start investigating>. -->
