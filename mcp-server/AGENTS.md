# mcp-server/ — `@devdigest/mcp`

- Local stdio MCP server, named `devdigest`, that lets Claude Code and other MCP clients use DevDigest.
- It calls the HTTP API of `server/`, which must already be running. That is the only link: no shared code.
- Built on `@modelcontextprotocol/server` 2.x. `tsx` runs the TypeScript source, so there is no build step.
- Read `./INSIGHTS.md` before working here.

## Commands

```sh
npm ci
npm test             # vitest, no Docker, keys or network
npm run typecheck    # src/ and test/
npm start            # npm prints to stdout, so clients run tsx on src/index.ts instead
npm run inspect      # MCP Inspector in the browser, config in inspector.json; a review started there costs money
```

- `DEVDIGEST_API_URL` sets the API address, by default `http://127.0.0.1:3001`.

## Where things live

- `src/index.ts`: reads the address and starts stdio.
- `src/server.ts`: `createServer(deps)` with the name, instructions and tools.
- `src/tools/`: one file per tool, with its texts and input schema: `list_agents`, `run_agent_on_pr`, `get_findings`, `get_conventions` and `get_blast_radius`.
- `src/api-client.ts`: the only file that sends requests. `src/api-schemas.ts`: the fields used from each answer.
- `src/lookup.ts`: finds a repo, PR and agent.
- `src/wait-for-run.ts`: reads a run until it stops running, the wait limit passes or the call is stopped.
- `src/run-answer.ts`: turns a run into the answer of `run_agent_on_pr` and `get_findings`. Pure: it sends no request and logs nothing.
- `src/review-list.ts`: turns the runs and reviews of a PR into the list of `get_findings`. Pure too.
- `src/blast-answer.ts`: turns a PR's blast radius into the answer of `get_blast_radius`. Pure too.
- `src/tool-result.ts`: the JSON answer, `ToolError` and the shared error handling.
- `src/constants.ts`: limits, timeouts, wait times and the server instructions.

## Rules

- stdout is only for MCP. Log with `console.error`, never `console.log`.
- zod 4, unlike `server/` and `client/`, and no import from `@devdigest/shared`.
- No raw errors to the model: no API error text, exception message or stack trace. A tool runs its work inside `runTool`.
- `run_agent_on_pr` never sets `readOnlyHint` or `idempotentHint` to `true`.
- Never call `run_agent_on_pr` on a real API in a check, because it costs money.
- Text from the API, such as a finding, a convention or a symbol name, appears only as a JSON value, never in our notes or errors. The exceptions are the "not found" errors, which name the imported repositories or some PR numbers.
- Only ids from API answers go into URLs, never the user's text. The one exception is a run id that was checked to be a uuid.

## Use when

- Setup, the tools, cost, limits or another MCP client → read `README.md`
