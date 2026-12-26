# Development Plan: safe errors

> Written before the change and not updated after it. For how things work now, read the code, `docs/` and `specs/`.

- **Goal:** an unexpected server error never shows its internals (SQL, parameter values, provider text) to the client, and a wrong `agentId` is refused as invalid input instead of failing in the database.
- **Packages:** `server/`, and `client/` for its copy of the contract only. `reviewer-core/` doesn't change, but its checks run because it uses the server copy.
- **Assumptions:**
  - The general message is "Internal error", the text the handler already uses when a response fails its schema.
  - "An empty body must still work" means it still reaches the handler. Today the handler answers it with 400 `invalid_run_request`, and that stays. It doesn't start a review.
  - Request errors of the framework (4xx) keep their status and message, because the message is harmless and tells the caller what to fix. Only their code changes.
  - Two useful texts are plain errors today, so they will appear only in the API log: "run `pnpm db:seed`" on a database without seed data, and GitHub's reason when `POST /repos/:id/poll` fails. The client doesn't call that route, and `dev.sh` seeds on start.
  - `{"all": true, "agentId": "not-a-uuid"}` and `{"agentId": ""}` become 422. Today the first runs all agents and the second returns 400. The client sends neither.
- **Out of scope:**
  - findings 1 and 3 in `FINDINGS.md`
  - `POST /pulls/:id/comments`, which shows GitHub's message on purpose
  - `AppError` responses, including the `details` some LLM adapters put in them
  - turning GitHub errors into `ExternalServiceError` (backlog item 16)
  - error text saved with a failed run, and the message of `POST /settings/test-connection`
  - Fastify's answers to unknown routes and malformed URLs, which don't go through this handler

## Requirements

- **R1:** When a request fails with an error the code didn't expect, the client gets code `internal_error` and the message "Internal error", with no other information about the cause. The status is the error's own when that is 500-599, and 500 in every other case that R2 doesn't cover.
- **R2:** When the framework refuses a request with a 4xx status, the client gets that status, the original message and a code that names the problem: `bad_request` (400), `payload_too_large` (413), `unsupported_media_type` (415) or `rate_limited` (429). Any other 4xx gets `bad_request`.
- **R3:** For the errors in R1 and R2, the API log still gets the complete original error.
- **R4:** Expected errors (`AppError`) and validation errors keep their status, code, message and details.
- **R5:** Starting a review with an `agentId` that isn't a uuid returns 422 `validation_error`, names the field in `details`, and doesn't reach the database.
- **R6:** Starting a review with no body, a JSON `null` or `{}` still returns 400 `invalid_run_request`. A uuid of an agent that doesn't exist still returns 404 `not_found`. A valid `agentId` or `all: true` still starts the review.

## Current state

- `server/src/app.ts:134` - `setErrorHandler`. The branches for validation, response serialization, `ZodError` and `AppError` stay. The end (lines 177-181) logs the error, then sends its raw message with `internal_error` for every status: change it.
- `server/src/app.ts:150` - the general 500 body to reuse.
- `server/src/platform/errors.ts` - the `AppError` classes. `BadRequestError` already uses the code `bad_request`. No change.
- `server/src/modules/reviews/routes.ts:32` - `RunRequest.parse(req.body ?? {})` in the handler. The only place in `server/src/modules/` that parses a body by hand.
- `server/src/modules/reviews/service.ts:46` - `resolveTargets` throws `invalid_run_request` and "Agent not found". No change.
- `server/src/vendor/shared/contracts/platform.ts:290` and `client/src/vendor/shared/contracts/platform.ts:290` - `RunRequest`, the same in both copies, with `agentId: z.string().optional()`.
- `server/src/modules/_shared/schemas.ts:11` - `IdParams`, the existing pattern for a uuid.
- **Who sends `agentId`:** only `useRunReview` in `client/src/lib/hooks/reviews.ts:124`, called by `RunReviewDropdown.tsx` with the id of a loaded agent or with `all: true`. Server tests send ids from the database. Nothing in `e2e/` does.
- **Who relies on codes or messages:** the client shows `error.message` in toasts and on error pages, and branches only on the status (`client/src/lib/providers.tsx:37`, `client/src/domains/skills/mutations.ts:37`, `SkillEditor.tsx:95`). It never compares `code`. No test expects `internal_error` or a raw message.

## Design decisions

- **The change stays inside `app.ts`** - the handler lives there, it is small, and tests can reach it through `app.inject`. *Based on:* `onion-architecture`, "Keep it small"
- **A 4xx is recognized by `statusCode`, not by an `FST_` code** - the rate-limit plugin throws a plain `Error` with only `statusCode` and a message. *Based on:* `server/node_modules/@fastify/rate-limit/index.js:61`
- **The route schema is `RunRequest.nullish()`, not `.optional()`** - Fastify passes `null` to the validator when a request has no body, so `.optional()` would refuse it. The contract itself stays a plain object. *Based on:* `validateParam` in `server/node_modules/fastify/lib/validation.js:350`
- **422 for a wrong `agentId`** - the status every zod failure returns here. *Based on:* `server/INSIGHTS.md`, 2026-12-20, "A well-formed request with bad content"

## Contracts

`RunRequest`, the same edit in both copies. The TypeScript type doesn't change:

```ts
export const RunRequest = z.object({
  agentId: z.string().uuid().optional(),
  all: z.boolean().optional(),
});
```

Error body, unchanged in shape (`ApiErrorBody`):

| Case | Status | `code` | `message` |
| --- | --- | --- | --- |
| Unexpected error | its own if 500-599, otherwise 500 | `internal_error` | `Internal error` |
| Framework refusal, 400 | 400 | `bad_request` | original |
| Body over 1 MB | 413 | `payload_too_large` | original |
| Unsupported content type | 415 | `unsupported_media_type` | original |
| Rate limit | 429 | `rate_limited` | original |
| Another 4xx | its own | `bad_request` | original |

- **Breaks:** nothing in the code or the existing tests. An invalid body on `POST /pulls/:id/review` keeps 422 `validation_error`, but its `details` get the shape every other route has (`instancePath`, `message`, and the zod issue under `params.issue`).

## Tasks

### T1. Unexpected errors are general for the client and complete in the log

- **Covers:** R1, R2, R3, R4
- **Side:** backend
- **Depends on:** none
- **Risk:** medium - every route uses this handler
- **Files it owns:**
  - `server/src/app.ts` - changed - the end of `setErrorHandler`, and the general body shared with the serialization branch
  - `server/README.md` - changed - what the error handler answers
- **Skills:** `onion-architecture`, `fastify-best-practices` (`rules/error-handling.md`), `drizzle-orm-patterns` (matches by import only, no query changes), `zod`, `security` (A02 and A10: a general message for the client, details only in the log)
- **Insights:** 2026-12-21, "Letting an LLM adapter's error reach a route" - `AppError` details are sent as they are. Leave that branch alone.
- **Steps:**
  1. Next to `BuildAppOptions`, add two module constants: the general error body (`internal_error`, `Internal error`), and a map from status to code for 400, 413, 415 and 429, as in "Contracts".
  2. Use the general body in the serialization branch too, so the text exists once. Its response doesn't change.
  3. Keep `app.log.error(err)` as the first line after the `AppError` branch, before any response is built.
  4. If `statusCode` is a number from 400 to 499, send that status, the code from the map (`bad_request` if it isn't there) and the error's message (`Bad request` if it has none). Then return.
  5. Otherwise send the general body, with the error's `statusCode` if it is a number from 500 to 599, else 500. Read nothing else from the error.
  6. Add a short comment that says why the message of a 5xx isn't sent: a failed query puts its SQL and parameters in the message.
  7. In `server/README.md`, update the error handler node in the "Request & DI flow" diagram, and add one bullet below it: framework 4xx errors keep their message and get their own code, anything unexpected becomes a general "Internal error", and the log has the details. Mention that `AppError` is the way to show the user a reason.
- **Existing tests to run:** in `server/`: `pnpm typecheck`, `pnpm check:layers`, `pnpm exec vitest run --exclude '**/*.it.test.ts'` - all pass
- **Done when:**
  - The three commands pass, and `known-layer-violations.json` is unchanged.
  - In `setErrorHandler`, an error's own message is sent only in the `AppError` branch and the 400-499 branch.
  - `app.log.error(err)` runs before both new responses.
  - The branches for validation, `ZodError` and `AppError` have no changed lines.

### T2. A review request with a wrong `agentId` is refused as invalid input

- **Covers:** R5, R6
- **Side:** contract
- **Depends on:** T1, only so that one implementer works in `server/` at a time. They share no file
- **Risk:** medium - this route starts every review, and `.optional()` instead of `.nullish()` would break the empty body
- **Files it owns:**
  - `server/src/vendor/shared/contracts/platform.ts` - changed - `agentId` in `RunRequest`
  - `client/src/vendor/shared/contracts/platform.ts` - changed - the same edit
  - `server/src/modules/reviews/routes.ts` - changed - the body moves into the route schema
  - `server/AGENTS.md` - changed - the legacy exception is gone
  - `server/docs/refactoring-backlog.md` - changed - item 6 is removed
- **Skills:** `onion-architecture`, `fastify-best-practices` (`rules/schemas.md`), `zod` (`references/schema-string-validations.md`, `references/object-optional-vs-nullable.md`; version 3 is installed), `security` (validate input where it enters)
- **Insights:** 2026-12-20, "A well-formed request with bad content" - a wrong shape is 422 through the schema, so don't throw `BadRequestError` here.
- **Steps:**
  1. Change `agentId` in both contract copies as in "Contracts". Make the same edit in each, and don't copy one file over the other.
  2. In the options of `POST /pulls/:id/review`, add `body: RunRequest.nullish()` next to `params`. Keep the rate limit.
  3. In the handler, replace the manual parse with `req.body ?? {}`. Keep the two conditional spreads and the call to `resolveTargets`.
  4. Replace the comment "Body stays a tolerant manual parse": the body may be missing, and Fastify validates a missing body as `null`, hence `.nullish()`.
  5. This is an older module. Don't move anything to `wiring.ts` and don't touch other handlers.
  6. In `server/AGENTS.md`, remove "(`POST /pulls/:id/review` is a legacy exception)" and the word "new" from that line, so the rule covers all routes.
  7. In the backlog, remove the whole section "6. Safe errors". Don't renumber the others, because they refer to each other by number.
- **Existing tests to run:**
  - `server/`: `pnpm typecheck`, `pnpm check:layers`, `pnpm exec vitest run --exclude '**/*.it.test.ts'`, and with Docker `pnpm exec vitest run .it.test` - all pass
  - `client/`: `pnpm typecheck`, `pnpm test` - all pass
  - `reviewer-core/`: `npm run typecheck`, `npm test` - all pass
- **Done when:**
  - All the commands above pass.
  - `RunRequest` is identical in both copies, and the diff of each contract file is one line.
  - `RunRequest.parse` appears nowhere in `server/src`.
  - The backlog has no item 6, and the other items keep their numbers.

## Order

The details, the review package and the checks between steps are in `.claude/agents/README.md`, "Steps".

1. The main session waits until the implementer of finding 1 is done, then takes the start snapshot, so its files stay out of this diff: `node .claude/skills/pr-self-review/scripts/review.mjs plan`
2. T1, then T2. They are small, so one implementer can do both
3. `architecture-reviewer`, `security-reviewer` and `test-writer`, in parallel
4. Fixes, only if they found something
5. Final checks
6. `plan-verifier`
7. The main session removes item 2 from `FINDINGS.md` and records the `server/INSIGHTS.md` correction below

## Final checks

- `cd server && pnpm typecheck && pnpm check:layers && pnpm test` (needs Docker, otherwise the integration tests are skipped) - all pass
- `cd client && pnpm typecheck && pnpm test` - all pass
- `cd reviewer-core && npm run typecheck && npm test` - all pass
- With the app running, `POST http://localhost:3001/pulls/00000000-0000-0000-0000-000000000000/review`. None of these starts a review or calls a model:
  - JSON body `{"agentId":"not-a-uuid"}` - 422 `validation_error`, `details` name `agentId`, no SQL
  - JSON content type with the body `{"agentId":` - 400 `bad_request`, with Fastify's message about invalid JSON
  - no body and no content type - 400 `invalid_run_request`
  - JSON body `{"agentId":"00000000-0000-0000-0000-000000000000"}` - 404 `not_found`, "Agent not found"
- Statements this change makes wrong:
  - `server/README.md`, error handler in the diagram - T1
  - `server/AGENTS.md`, legacy exception - T2
  - `server/docs/refactoring-backlog.md`, item 6 - T2
  - `FINDINGS.md`, item 2 with its table row - the main session
  - `server/INSIGHTS.md`, 2026-12-21, "Letting an LLM adapter's error reach a route" - the main session adds a new entry that supersedes it in part: a plain `Error`, such as the OpenRouter adapter's, now reaches the client as "Internal error". The `details` of an `AppError` are still sent as they are, so the advice to catch adapter errors in the service still holds
- No new or reworked page for `doc-writer`.

## For the test writer

- `server/test/error-handler.test.ts` - new, unit, no database. Build the app with `buildTestApp()` and add small routes that throw, before the first `inject`:
  - an `Error` whose message contains SQL and an id - 500, and the whole body equals `{ error: { code: 'internal_error', message: 'Internal error' } }`
  - the same error - `app.log.error` was called with the original error object
  - an error with `statusCode: 503` - 503 with the general body
  - an error with `statusCode: 302` - 500 with the general body
  - an error with `statusCode: 429` and a message - 429 `rate_limited` with that message. The real plugin isn't registered in tests
  - an error with `statusCode: 418` - 418 `bad_request` with its message
  - a `ConfigError` with details - 500 `config_error`, message and details unchanged
  - malformed JSON on `POST /settings/test-connection` - 400 `bad_request`, Fastify's message, and the error is logged
  - content type `application/xml` with a body on the same route - 415 `unsupported_media_type`
  - a JSON body over 1 MB on the same route - 413 `payload_too_large`
- `server/test/routes-smoke.test.ts` - changed:
  - `POST /pulls/<uuid>/review` with `{"agentId":"not-a-uuid"}` - 422 `validation_error`, `details` name `agentId`. It needs no database, because validation runs before the handler
- `server/test/reviews.it.test.ts` - changed:
  - no body, JSON `null` and `{}` - each 400 `invalid_run_request`
  - a uuid of an unknown agent - 404 `not_found`
  - a valid `agentId` and `all: true` are already covered there
- No existing test should fail because of this change.

## For the reviewers

- **Architecture:** the same edit in both contract copies, no new imports in `app.ts`, and no other handler changed in `reviews/routes.ts`.
- **Security:** no path sends the message, `cause` or `details` of an unexpected error, and the rule for 4xx can't pass on a database or provider error. The rate limit on the review route is still there.

## Risks and open questions

- An error of a library with a 4xx `statusCode` would still show its message. Drizzle's and postgres.js's own errors have no such field, and `platform/resilience.ts` reads `status` first for provider errors. The security reviewer checks this.
- The user sees less when something unexpected fails: "Internal error" instead of a technical text. The reason is in the API log. Where the user can act on it, the code should throw an `AppError`; backlog item 16 does that for GitHub.
- `{"agentId":…}` in a form Postgres accepts but zod doesn't, such as a uuid without dashes, is now refused. The API itself never returns ids in that form.
