# mcp-server/ — Engineering Insights

- Read before working in this module; entries are high-confidence guidance.
- Append-only via `.claude/skills/engineering-insights` — add entries at the end of the matching section; never edit or delete existing lines.

## What Works
<!-- - **YYYY-MM-DD** — <approach that proved itself> → <when to use it>. Evidence: `path/file.ts` (`symbol`). -->

## What Doesn't Work
<!-- - **YYYY-MM-DD** — <dead end or antipattern> → <what to do instead>. Evidence: `path/file.ts` (`symbol`). -->
- **2026-12-27** — Showing a saved review as `done` → the API saves a review before its run ends, so the run can still be `running`, or end as `failed` or `cancelled` → take the status from `GET /pulls/:id/runs`, and read the runs before the reviews, or a run that finishes in between is missing from both. Keep the run's `error` out of the schema, because it can quote a provider's message. Evidence: `src/review-list.ts` (`buildReviewList`), `src/tools/get-findings.ts` (`readReviewList`), `src/api-schemas.ts` (`pullRunsSchema`).

## Codebase Patterns
<!-- - **YYYY-MM-DD** — <convention or design decision not visible from one file>. Evidence: `path/file.ts` (`symbol`). -->
- **2026-12-27** — Changing an API answer that this package reads → change `src/api-schemas.ts` in the same task: the package has its own schemas and its tests use a fake API, so neither the typecheck nor the tests notice. If the PR status `needs_review` changes, change `NEEDS_REVIEW_STATUS` too, or the out-of-date note disappears without an error. Then call the changed tool once against the real API. Evidence: `src/api-schemas.ts` (`pullsSchema`), `src/review-list.ts` (`NEEDS_REVIEW_STATUS`).
- **2026-12-27** — Adding a tool → use `z.strictObject` for its input, because `z.object` drops a misspelled argument without a word, and pass `context.mcpReq.signal` to every request and wait. Without the signal, polling goes on after the user stops the call, and the process stays alive after the client closes. Evidence: `src/tools/get-findings.ts` (`inputSchema`), `src/wait-for-run.ts` (`waitForRun`), `test/stdio.test.ts`.
- **2026-12-30** — Continuing a cut review from the list of `get_findings` (`repo` and `pr`) at an `offset` with its `run_id` → don't suggest that offset in a note; send the model to the `run_id` from the start. `GET /pulls/:id/reviews` returns findings in no fixed order and `GET /runs/:id` orders them by id, so findings with the same severity, file and line can swap places, and one could be skipped. Evidence: `src/review-list.ts` (`MORE_FINDINGS_NOTE`), `server/src/modules/reviews/repository/review.repo.ts` (`reviewsForPull`, `getRunReview`).

## Tool & Library Notes
<!-- - **YYYY-MM-DD** — <dependency quirk, version gotcha, surprising default> → <how to handle it>. -->
- **2026-12-27** — Testing against a fake API with the MCP Inspector → it ignores `DEVDIGEST_API_URL` from the terminal and calls the real API on port 3001, where `run_agent_on_pr` starts a paid review without asking → set `env` in a copy of `inspector.json`. Before raising the Inspector's version, check again that it listens only on `127.0.0.1` and refuses requests without its token or from another origin. Evidence: `inspector.json`, `package.json` (`inspect`).
- **2026-12-28** — In the MCP Inspector, `get_findings` with only `run_id` fails with "repo: Too small" → after a text field is filled in and cleared, the form sends `"repo": ""` instead of leaving it out, and the tool refuses empty text → switch on "Edit as JSON" and send only `{"run_id": "<run id>"}`. It isn't a bug in the tool: a `repo` that is really left out works. Seen in Inspector 2.13.0. Evidence: `src/tools/get-findings.ts` (`inputSchema`).

## Recurring Errors & Fixes
<!-- - **YYYY-MM-DD** — <symptom> → cause: <cause> → fix: <fix>. Evidence: `path/file.ts` (`symbol`). -->

## Session Notes
<!-- ### YYYY-MM-DD, then one bullet per point the session accomplished or decided. -->

## Open Questions
<!-- - **YYYY-MM-DD** — <unresolved question> — <where to start investigating>. -->
