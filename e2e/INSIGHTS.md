# e2e/ — Engineering Insights

- Read before working in this module; entries are high-confidence guidance.
- Append-only via `.claude/skills/engineering-insights` — add entries at the end of the matching section; never edit or delete existing lines.

## What Works
<!-- - **YYYY-MM-DD** — <approach that proved itself> → <when to use it>. Evidence: `path/file.ts` (`symbol`). -->

## What Doesn't Work
<!-- - **YYYY-MM-DD** — <dead end or antipattern> → <what to do instead>. Evidence: `path/file.ts` (`symbol`). -->
- **2026-12-19** — A flow that clicks right after `wait --url` fails now and then ("open the PR row — Command failed") → `agent-browser find … click` doesn't wait for the element, and the URL changes before the data loads. Put a `wait --text` for the same text just before the click. Evidence: `specs/04-pr-findings.flow.json`, `specs/05-pr-diff.flow.json`.
- **2026-12-28** — `wait --text "Blast Radius"` never finds a card's title although it is on the page → `SectionLabel` shows titles in capitals through CSS, and the browser's visible text is then "BLAST RADIUS" → wait for text in the card that no style changes. Evidence: `specs/02-repo-pulls-detail.flow.json`, `../client/src/vendor/ui/primitives/SectionLabel.tsx`.

## Codebase Patterns
<!-- - **YYYY-MM-DD** — <convention or design decision not visible from one file>. Evidence: `path/file.ts` (`symbol`). -->
- **2026-12-19** — A flow for the Timeline's run rows, run cost or the PR-list COST column can't pass on seeded data → the seed inserts a review with findings for PR #482 but no `agent_runs` row, so there is no run in the Timeline and COST shows "—". FINDINGS, SCORE and the review accordion do have data. Extend the seed first (an `agent_runs` row linked through `reviews.run_id`), then write the flow. Evidence: `../server/src/db/seed.ts` (`t.reviews` insert), `specs/04-pr-findings.flow.json`.

## Tool & Library Notes
<!-- - **YYYY-MM-DD** — <dependency quirk, version gotcha, surprising default> → <how to handle it>. -->

## Recurring Errors & Fixes
<!-- - **YYYY-MM-DD** — <symptom> → cause: <cause> → fix: <fix>. Evidence: `path/file.ts` (`symbol`). -->
- **2026-12-19** — `scripts/e2e.sh` prints long GitHub `HttpError: Not Found` stack traces although all flows pass → cause: only the database and ports are isolated. The API still reads `~/.devdigest/secrets.json`, so with a saved GitHub token it calls the real GitHub for the demo repo `acme/payments-api`, which doesn't exist → fix: ignore them and judge the run by the `N/N flows passed` line. Never add a flow that submits something to GitHub: it would use your real token. Evidence: `../server/src/platform/config.ts` (`secretsPath`), `../scripts/e2e.sh`.
- **2026-12-22** — A page returns 500 with `Cannot find module './vendor-chunks/…'` during `scripts/e2e.sh` → cause: the script isolates the ports and the database, but its `next dev` runs in `client/` and writes the same `client/.next` as a dev server running at the same time → fix: stop the dev server (`./scripts/dev.sh`) before the e2e run, and don't start it until the run ends. Evidence: `scripts/e2e.sh` (`next dev -p "$WEB_PORT"`).

## Session Notes
<!-- ### YYYY-MM-DD, then one bullet per point the session accomplished or decided. -->

## Open Questions
<!-- - **YYYY-MM-DD** — <unresolved question> — <where to start investigating>. -->
