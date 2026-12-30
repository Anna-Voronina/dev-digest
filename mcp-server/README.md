# `@devdigest/mcp`: DevDigest from Claude Code

A local MCP server, named `devdigest`, that lets Claude Code and other MCP clients use DevDigest: list your reviewer agents, run one on a pull request, read the findings, see what a pull request may affect and read a repository's accepted conventions. It talks over stdio to the client and over HTTP to the DevDigest API, which must be running. To change the code, read [`AGENTS.md`](./AGENTS.md).

> [!WARNING]
> **Accepting this server lets the checked-out branch run code on your computer.** Claude Code runs the code in `mcp-server/` as soon as it starts, with your user rights and before any approval prompt. Claude Code 2.1.358 did not ask again after a file in `mcp-server/src/` changed and it was restarted.
>
> Before opening a branch you don't trust:
>
> 1. Switch the server off with `/mcp disable devdigest`.
> 2. Close Claude Code in this folder.
> 3. Check out the branch.
>
> Switch the server on again only when you're back on a branch you trust.
>
> These steps cover only this server. Before you run anything from the branch or start Claude Code there, also read its scripts, `.mcp.json` and `.claude/`.

## Set up Claude Code

1. From the repository root, run `./scripts/dev.sh`. It installs this package and starts the API. It doesn't start the MCP server. With `--db-only` it does neither. If it warns that `npm ci` failed, run `npm ci` in `mcp-server/`.
2. Start Claude Code in the repository and accept the project's `devdigest` server. Claude Code starts it from [`.mcp.json`](../.mcp.json).
3. Run `/mcp`: `devdigest` is connected, with five tools.

To check the whole path for free, ask "Which DevDigest agents do I have?".

A review also needs the model key of its agent, and importing pull requests needs a GitHub token. See the [root README](../README.md) for both.

A new chat loads only the tool names and the short server instructions. A tool's definition loads when it's needed.

## Switch it off and on

| To | Run |
|----|-----|
| Switch the server off | `/mcp disable devdigest` in Claude Code |
| Switch it on again | `/mcp enable devdigest` in Claude Code |
| Remove your approval, so Claude Code asks again | `claude mcp reset-project-choices` in a terminal |

Claude Code remembers "off" and "on" for this project on this computer. The choice isn't in git.

## Tools

| Tool | What it does | Inputs | Costs money |
|------|--------------|--------|-------------|
| `list_agents` | Lists your reviewer agents: id, name, description, model and whether each is enabled | none | no |
| `run_agent_on_pr` | Runs one agent on a pull request, waits and returns the verdict, score and findings | `repo`, `pr`, `agent` | **yes** |
| `get_findings` | Returns the reviews of a pull request with their findings, or one review | `repo` and `pr` with optional `min_severity`, or `run_id` with optional `min_severity`, `include_details`, `offset` | no |
| `get_conventions` | Returns the accepted conventions of a repository and the number of pending ones | `repo` | no |
| `get_blast_radius` | Returns what a pull request may affect: the callers of the symbols in its changed files, and the endpoints and cron jobs they lead to | `repo`, `pr` | no |

Inputs:

- `repo` is `owner/repo`, for a repository already added in DevDigest. `pr` is the pull request number.
- `agent` is an id or a name from `list_agents`. A name is matched without case, and is refused if several agents have it.
- `run_id` is the uuid of one review run.
- `min_severity` is `CRITICAL`, `WARNING` or `SUGGESTION`, and leaves out less severe findings.
- `include_details` adds each finding's explanation and suggestion, and the review's summary. Only with `run_id`.
- `offset` is how many findings to skip. Only with `run_id`.

An argument that a tool doesn't know is an error, and so is `include_details` or `offset` with `repo` and `pr`.

With `repo` and `pr`, `get_findings` lists each agent's latest review and the reviews that are running. A review is `running`, `done`, `failed` or `cancelled`, and only a `done` one has a verdict, score, counts and findings. Each review shows its 20 most severe findings, and `more_findings` says how many are over that limit, not counting those that `min_severity` left out. A run that failed without saving a review isn't listed.

`run_agent_on_pr`, `get_blast_radius` and `get_findings` with `repo` and `pr` first sync the repository's pull request list from GitHub, which can import pull requests into DevDigest. `get_blast_radius` then also loads the pull request, which saves its current changed files, as opening its page does.

`get_blast_radius` reads the index that DevDigest saved and calls no model. A file and line in its answer belong to `indexed_commit`, which can be older than the pull request. Notes say so when the map is incomplete: the index is incomplete, a changed code file isn't in it, or not all of the pull request's files are saved. An empty list may then be wrong.

Its endpoints and cron jobs come from each caller's file and the files that import it. So one can be listed that never runs the changed code, and one that is further away is missing.

## Examples

| You ask | Claude Code calls |
|---------|-------------------|
| "Which DevDigest agents do I have?" | `list_agents` |
| "Review PR 42 in owner/repo with the Security Reviewer." | `run_agent_on_pr` with `repo: "owner/repo"`, `pr: 42`, `agent: "Security Reviewer"` |
| "What did DevDigest find on PR 42 in owner/repo?" | `get_findings` with `repo: "owner/repo"`, `pr: 42` |
| "Explain the critical findings of that review." | `get_findings` with that `run_id`, `min_severity: "CRITICAL"`, `include_details: true` |
| "What can PR 42 in owner/repo break?" | `get_blast_radius` with `repo: "owner/repo"`, `pr: 42` |
| "What are the conventions of owner/repo?" | `get_conventions` with `repo: "owner/repo"` |

A finished review, with made-up values. The server sends it as compact JSON, and it is indented here:

```json
{
  "run_id": "11111111-1111-4111-8111-111111111111",
  "status": "done",
  "agent": "Security Reviewer",
  "verdict": "request_changes",
  "score": 53,
  "counts": { "critical": 1, "warning": 1, "suggestion": 0 },
  "findings": [
    { "severity": "CRITICAL", "category": "security", "file": "src/config.ts", "lines": "12", "title": "Secret key in the source" },
    { "severity": "WARNING", "category": "perf", "file": "src/users.ts", "lines": "45-52", "title": "One query per user" }
  ]
}
```

Findings that you dismissed in DevDigest are left out, also from the counts. The counts cover all other findings, whatever `min_severity` and `offset` are.

A blast radius, with made-up values:

```json
{
  "repo": "owner/repo",
  "pr": 42,
  "indexed_commit": "0123456789abcdef0123456789abcdef01234567",
  "totals": { "symbols": 2, "callers": 2, "endpoints": 1, "crons": 0 },
  "symbols": [
    {
      "symbol": "formatPrice",
      "file": "src/money.ts",
      "caller_count": 2,
      "callers": [
        { "name": "listOrders", "at": "src/orders.ts:31" },
        { "name": "money.test.ts", "at": "test/money.test.ts:8", "test": true }
      ],
      "endpoints": ["GET /orders"],
      "crons": []
    }
  ],
  "symbols_without_callers": [{ "symbol": "parsePrice", "file": "src/money.ts" }]
}
```

## Cost

Only `run_agent_on_pr` starts a review, and a review makes paid model calls. Claude Code asks for your approval before each call, also in auto mode (checked with version 2.1.358), and refusing starts no review. Other clients may ignore this setting.

What protects you from paying twice:

- If the same agent is already reviewing the pull request, the tool waits for that run and starts nothing.
- The start request is sent once. If it gets no usable answer, the error says that a review may have started: check the PR's **Agent runs** tab before starting another.
- Once a run exists, every error names its run id, so you can read the result with `get_findings` for free.

What doesn't protect you:

- After a review has finished, another `run_agent_on_pr` call starts a new one.
- Two calls at the same moment can start two reviews.
- Stopping the call ends only the waiting. The review goes on and still costs money, and there is no tool to cancel it.

## Limits

| Limit | Value |
|-------|-------|
| Wait in `run_agent_on_pr`. After that it returns status `running` and the run id, to read later with `get_findings` | 10 minutes |
| Findings of one review read by `run_id`. The note gives the `offset` for the next ones | 50, or 20 with `include_details` |
| Findings of each review listed with `repo` and `pr`. `more_findings` counts the rest | 20 |
| Each title, explanation, suggestion and summary. Cut text ends with `… [shortened]` | 800 characters |
| Agent description in `list_agents` | 200 characters |
| Conventions in one answer, with no way to read the rest | 50 |
| Symbols with callers in a blast radius, the highest-ranked first. The totals count all of them | 30 |
| Symbols without callers in a blast radius, each with its file | 100 |
| Callers of one symbol that DevDigest returns. `caller_count` counts all of them | 20 |
| Pull requests read from GitHub in one sync | the 50 most recently updated |
| Review starts that the API accepts | 10 per minute |
| Other API requests, shared with the web app. A waiting call uses about 12 per minute | 120 per minute |

- `get_findings` with a `run_id` doesn't wait: for a running review it answers `running` at once.
- The model isn't told why a run failed, because a provider's error can quote a key or the raw answer. Read the reason in DevDigest, in the PR's **Agent runs** tab.
- A review without a run, such as the seeded demo one, is listed with `run_id: null` and its findings. Their explanations, and any findings over the limit, are only in DevDigest.
- Findings, conventions and the blast radius quote repository content, which can hold instructions aimed at the model. The server instructions tell the model to treat them as data, which lowers this risk but doesn't remove it.

### When a review may be out of date

The list from `get_findings` with `repo` and `pr` has a note when it shows a `done` review and DevDigest knows that the newest commit hasn't been reviewed. **No note** appears in these cases, so a result can be out of date without one:

- the pull request is merged or closed
- you read one review by `run_id`
- an older review by one agent is listed after another agent reviewed the newest commit
- there is no GitHub token, or the sync with GitHub failed, so DevDigest doesn't know about the new commit
- you push while a review that `run_agent_on_pr` started is still running, and read its answer
- a review got an empty diff, and DevDigest still marked the commit as reviewed (item 2 of the [backlog](../server/docs/refactoring-backlog.md))

A `run_agent_on_pr` call that joins a running review says that it may not include the latest push.

## Another API address

The server calls `http://127.0.0.1:3001` unless `DEVDIGEST_API_URL` is set. `.mcp.json` passes the variable on, so set it in the environment that starts Claude Code:

```sh
DEVDIGEST_API_URL=http://127.0.0.1:4001 claude
```

The address must be `http` or `https`, without a user, password, query or fragment. Otherwise the server exits with a message on stderr. The API has no authentication, so keep it on your own computer.

## Other clients

Any MCP client that starts stdio servers can run it. Run `./scripts/dev.sh` first, then configure the client with absolute paths:

- **Command:** `<repository>/mcp-server/node_modules/.bin/tsx`
- **Argument:** `<repository>/mcp-server/src/index.ts`
- **Environment:** `DEVDIGEST_API_URL`, only for another address

Don't use `npm start` as the command: npm prints to stdout, which is reserved for MCP messages.

The warning at the top applies here too: the client runs the code of the checked-out branch. A client may also not ask before `run_agent_on_pr`.

Codex stops a tool call after 60 seconds by default, and a review can take longer. The review goes on in DevDigest. While it runs, calling `run_agent_on_pr` again with the same agent joins it. If it may have finished, call `get_findings` with `repo` and `pr` instead, because `run_agent_on_pr` would start a new paid review.

## Try it without Claude Code

The MCP Inspector calls the tools by hand, on a page in the browser. The API must be running. From `mcp-server/`:

```sh
npm run inspect
```

Switch on `devdigest`, open the **Tools** tab, choose `list_agents` and run it.

**The Inspector doesn't ask for approval:** calling `run_agent_on_pr` there starts a paid review at once.

**The page waits up to 11 minutes for an answer,** set by `requestTimeout` (in milliseconds) in `inspector.json`. Without it, the Inspector gives up after 60 seconds, which can be before a review has finished. The terminal command below doesn't use this setting. If a `run_agent_on_pr` call times out anyway, don't call it again yet: the review may have started. Call `get_findings` with `repo` and `pr`, which is free and shows whether the review is running or done.

**It always calls `http://127.0.0.1:3001`,** also when `DEVDIGEST_API_URL` is set in the terminal. For another address, add `"env": { "DEVDIGEST_API_URL": "<address>" }` to the server in `inspector.json`, and don't commit it.

To print a tool's answer in the terminal instead:

```sh
npx @modelcontextprotocol/inspector@2.13.0 --cli --config inspector.json --server devdigest --method tools/call --tool-name list_agents
```

The Inspector's version is fixed on purpose, because `npx` downloads it and `npm audit` doesn't check it. To update it, change it here and in the `inspect` script of `package.json`.
