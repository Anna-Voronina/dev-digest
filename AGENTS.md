# DevDigest — agent guide

- Local-first AI PR reviewer.
- Course starter: Part-0 works end to end; each milestone (M1-M8, `README.md` → Roadmap) adds one feature.
- Empty DB tables, optional prompt slots and `T1.x`/`L04`-style comments are scaffolding — don't delete them.

## Before answering

- Identify the topic, then read its doc from "Use when" below and the relevant package's `docs/`, `specs/` and `INSIGHTS.md` FIRST (if present) — they're curated and may already answer it.
- Then read code.
- Record non-obvious findings as you go, and at the end of a meaningful task run the `engineering-insights` skill (`.claude/skills/engineering-insights/SKILL.md`; append-only, no duplicates). Do not skip the wrap-up.
- Subagents don't record or wrap up: they list what is worth recording in their report, and the main session records it.

## Commands

- `./scripts/dev.sh` — Postgres + migrate + seed + API :3001 + web :3000 (`--db-only`, `--no-seed`, `--no-client`)
- `./scripts/e2e.sh` — hermetic e2e on isolated ports
- Package managers — run commands inside the package:
  - **pnpm**: `server/`, `client/`, `evals/`
  - **npm**: `reviewer-core/`, `e2e/`, `mcp-server/`
- After a change, typecheck + test every package you touched.

## Conventions (not obvious from code)

- NOT a monorepo workspace — each package has its own package.json/lockfile; cross-package code is shared via tsconfig path aliases.
- `server` imports `reviewer-core` as TS source — a reviewer-core change is a server change; run both test suites.
- `@devdigest/shared` exists twice — change both, then diff them:
  - `server/src/vendor/shared` (used by server + reviewer-core)
  - `client/src/vendor/shared` (a copy that has already drifted)
- Where a skill differs from an `AGENTS.md`, the `AGENTS.md` wins. `server/AGENTS.md` and `client/AGENTS.md` list more differences:
  - `zod`: version 3 is installed, so v4-only features don't work. Only `mcp-server/` and `evals/` have version 4
  - `security`: written for Express, MongoDB and JWT, so apply only what fits this stack
- Package knowledge lives in two folders:
  - `docs/`: how something works now
  - `specs/`: what it must do; a PR that changes this behavior also updates the spec
- A spec with `Status: draft` isn't a requirement: use its last approved version from git, and if you can't get it, ask the user. Only `spec-creator` works on drafts
- One package → that package's folders; several packages → root `docs/` and root `specs/`.

## Do-not-touch

- `server/src/db/migrations/` — never hand-edit; generate a new migration.
- Security posture: the API is unauthenticated by design (loopback + Host/Origin guard). Don't widen CORS, bind address or Docker ports unless asked.
- Secrets never go in git, the DB or `AppConfig`. Never commit `.env` or `server/clones/`.
- Never run `docker compose down -v` — it deletes the `devdigest_pgdata` volume.

## Use when

- Stack, architecture, review flow, how to run → read `README.md`
- Adding/moving tests or editing CI workflows → read `TESTING.md`
- Writing or changing a regular `*.test.ts` file → use the `unit-testing` skill
- Building a feature or fixing a bug with the agents → pick a track in `.claude/agents/README.md`, and stop for the user after every step
- Testing a skill, an agent or these guides with evals, or changing their cases, models or thresholds → read `evals/README.md`
- Writing or changing a spec → read `specs/README.md`
- Before opening a PR → ask the user to run `/pr-self-review`
- Editing an agent's system prompt or default model → read `docs/agent-prompts/`
- How the PR intent is generated, what it's based on, what it hides in a review or which text goes to which model → read `specs/intent-layer.md`
- How Files changed groups files by role (Smart Diff), which files start hidden, which findings it shows or where it puts them → read `specs/smart-diff.md`
- What the Blast Radius map shows on the card, in the graph or in the MCP tool, what counts as a caller, endpoint or cron job, why callers are missing, or what "Rebuild index" does → read `specs/blast-radius.md`
- Which documents a review gets, how they are found, attached and counted, or what the run trace shows about them → read `specs/2026-12-29-project-context.md`
- What the PR Brief card, Risk areas or Review focus show, what its model gets and what is cut first, how the answer is checked, when a brief is outdated, or how a click opens a file on Files changed → read `specs/2026-12-30-pr-brief.md`
- Working inside a package → read its AGENTS.md: `server/AGENTS.md`, `client/AGENTS.md`, `reviewer-core/AGENTS.md`, `e2e/AGENTS.md`, `mcp-server/AGENTS.md`
- Exception: `e2e/specs/` holds test-flow JSON, not requirements.
