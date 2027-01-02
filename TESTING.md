# Testing & CI strategy

DevDigest is seven independent packages (no workspace), so testing is organised
as **one suite per package**, each with its own CI workflow, runner, and path
filter. A package's suite runs only when that package (or a package it depends
on at type-check time) changes.

## Philosophy — typological, not exhaustive

We do **not** chase line coverage. Each suite covers the *kinds* of things that
can break in that layer — one happy path plus the edge that actually matters per
workflow — and deliberately skips the rest. Concretely:

- **Test behaviour at the seams**, not implementation details. Routes, adapters,
  contracts, the review pipeline, the rendered component.
- **Mock the outside world.** LLMs, GitHub, and git are stubbed via
  `server/src/adapters/mocks.ts` so unit tests are hermetic and key-free.
- **One real integration per data-backed workflow**, against a real Postgres —
  not a mock DB — because the bugs there live in SQL, migrations, and wiring.
- **A few end-to-end browser flows** over the *main* user journeys, on seeded
  data, with no LLM in the loop.

If a test wouldn't catch a class of regression we care about, we don't write it.

## Suite map

| Suite | Package | Kind | Runner | Workflow | Docker? |
|-------|---------|------|--------|----------|---------|
| client | `client/` | component / unit (jsdom) | vitest | `client.yml` | no |
| server-unit | `server/` | unit (hermetic) | vitest | `server-unit.yml` | no |
| server-integration | `server/` | integration (real Postgres) | vitest | `server-integration.yml` | **yes** |
| reviewer-core | `reviewer-core/` | unit (engine) | vitest | `reviewer-core.yml` | no |
| mcp-server | `mcp-server/` | unit + stdio process (fake API) | vitest | `mcp-server.yml` | no |
| agent-runner | `agent-runner/` | unit + bundle start | vitest | `agent-runner.yml` | no |
| e2e web | `e2e/` | browser e2e (deterministic) | agent-browser + `run.ts` | `e2e-web.yml` | yes (stack) |
| evals | `evals/` | evals of skills, agents and guides (**paid model calls**) + unit tests of the package | vitest | `evals.yml` | no |

## What each suite covers

**client** — components render and react to interaction (React Testing Library
+ jsdom). `fetch` is mocked; no API, DB, or browser. Covers the PR-review
surface (list, diff, findings, run controls) and the agent editor.

**server-unit** — the DB-free majority: adapters, prompt assembly, grounding,
repo-intel ranking & indexing, pricing, route smoke. The `typecheck` job also
runs `pnpm check:layers` (Onion Architecture import rules). Both jobs run on
Linux only.

**server-integration** — the `*.it.test.ts` files. Each starts a real Postgres
(pgvector) via testcontainers, builds the Fastify app, migrates + seeds, and
drives routes end-to-end: reviews + run lifecycle (incl. grounding), agents CRUD,
skills CRUD + agent skill links + skills in the prompt, conventions extraction,
repo-intel symbol clamping, pulls comments, settings models. They self-skip when
Docker is unavailable.

**reviewer-core** — the pure engine: `toReview` selection, prompt construction,
and a `run` with a stubbed model → grounded findings. No DB / GitHub / FS.

**mcp-server** — the stdio MCP server: its tools with their answers and errors, the API client, and the real server process over stdio. Only the HTTP API is faked, so no test can start a paid review. No Docker, keys or network.

**agent-runner** — the CI runner: reading an exported agent, parsing the PR diff, and a whole run with a stubbed model and GitHub → posted review, result file and exit code. CI also builds the bundle and checks that it starts, because the tests import the source, not the bundle. No Docker, keys or network.

**e2e web** — see `e2e/README.md`. Deterministic agent-browser flows over the
main journeys (boot → PR list → PR detail; agents) against a real seeded stack.
No `chat`, no model key.

**evals** — check the Claude Code setup, not the app: does a skill improve the result, does an agent follow its rules, does a session read the right guide. Model answers vary, so a case has a pass threshold. In CI, `evals.yml` runs the free checks first, then only the evals of changed skills and agents. Those fail the PR check. The workflow evals only report. CI needs the `OPENROUTER_API_KEY` secret and skips PRs from forks. Locally the evals use the Claude Code subscription. See `evals/README.md`.

## Running locally

```sh
# per package
cd client        && pnpm test           # + pnpm typecheck
cd reviewer-core && npm test
cd mcp-server && npm test            # + npm run typecheck
cd agent-runner && pnpm test         # + pnpm typecheck, pnpm build; needs the deps of reviewer-core/ and server/
cd evals && pnpm typecheck && pnpm exec vitest run src/ && pnpm eval:quality   # free checks, no model

# server — the unit/integration split (see note below)
cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'   # unit, no Docker
cd server && pnpm exec vitest run .it.test                      # integration, needs Docker
cd server && pnpm test                                          # both

# browser e2e (needs the full stack + agent-browser CLI)
./scripts/dev.sh
npm i -g agent-browser && agent-browser install
cd e2e && npm install && npm test
```

## Conventions

- **Integration tests end in `*.it.test.ts`.** The unit lane excludes that glob
  (`vitest run --exclude '**/*.it.test.ts'`); the integration lane selects only
  it (`vitest run .it.test`). A DB-backed test that imports `test/helpers/pg.ts`
  must use the `.it.test.ts` suffix.
- **`server/package.json` is `skip-worktree`** (a local variant diverges from the
  committed file). CI therefore invokes the split with
  `pnpm exec vitest run …` rather than relying on committed `test:unit` /
  `test:integration` scripts.
- **Hermetic by default.** Reach for `src/adapters/mocks.ts` (MockLLMProvider,
  MockGitClient) rather than real network/keys.
- **Build the server app with `buildTestApp()`** (`server/test/helpers/app.ts`), never `buildApp()` directly. It starts with an empty key store instead of `~/.devdigest/secrets.json` and mocks every model provider, git and remote file downloads, so a forgotten mock can't make a real, paid call, change a clone or download from the internet. Without a `db`, it gets a database address that can't be reached: the app marks running reviews as failed when it starts, so a test must never use the development database. Pass only the adapters the test checks.
- **E2E specs are deterministic batch JSON** (`e2e/specs/*.flow.json`) using
  only `--url` / `--text` / `find` locators — never the AI `chat` command.
- **CI is path-filtered per package.** Cross-package source aliases are encoded
  in each workflow's `paths:` (e.g. `reviewer-core/**` triggers `server-unit`
  because the server type-checks against `../reviewer-core/src`).
- **`server/clones/**` is runtime data** (git-ignored) and never collected by
  any suite.
