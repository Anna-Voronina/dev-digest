# Blast Radius

Show what a PR may affect outside its diff: who calls the symbols in its changed files, and which endpoints and cron jobs may depend on them. The map is on the PR page and in the MCP tool `get_blast_radius`.

## Where the data comes from

- The map comes only from the repository's saved index. Nothing is parsed, the clone isn't read and no model is called.
- The index holds the code of one commit of the default branch, which isn't the PR's head. Changed symbols, callers and line numbers are those of that commit.
- The changed files are the PR's saved files.
- Without a usable index the map is empty, with a reason.
- Prior PRs don't come from the index. They take one GitHub request.
- Each map request writes one log line: the index status and commit, the number of changed files, the totals and the time taken.

## What the map contains

### Changed symbols and callers

- A changed symbol is a top-level function, class, interface, type, enum or function-valued variable of a changed file, or a class method, exported or not.
- A caller is a call, a `new` or a JSX tag with the symbol's name, in another file that imports it. Type-only imports count.
- The name must be exported by exactly one of the files that the calling file imports. If none of them exports it, files behind an imported index file (`index.ts` and the like) count too, over several index files in a row.
- A symbol's own file is never among its callers. Two changed files with a symbol of the same name are two entries.
- A caller is named after the closest symbol above the line, or after its file if there is none. A function that calls a symbol several times is listed once, at the first call.
- Test files count as callers. They are marked "test" and come last, so they never push another caller out of the limit.
- A client file that calls a changed client function is a normal caller.

### Endpoints and cron jobs

They are an estimate per file, found in two steps: in the caller's own file, and in the files that import it directly. A listed one may never run the changed code. Test files never add any.

- **Endpoint:** `get`, `post`, `put`, `patch`, `delete`, `options` or `head` called on `app`, `router`, `fastify` or `server` with a quoted path, also with the path on a later line. `method` and `url` written on one line count too.
- **A path with a variable,** such as `POST /findings/:id/${action}`, is shown as written.
- **`api.get(...)` isn't an endpoint,** because it usually calls one.
- **Cron job:** a cron expression passed to `cron`, `schedule` or `CronJob`.
- **Background job:** `register` or `enqueue` with a job name counts as a cron job, shown as `job:<name>`, if the line has a word such as "job", "sync" or "index".
- **Comments:** lines that start with `//`, `*` or `/*` are skipped.

## Order and limits

- Symbols with callers are sorted by the rank of their most important caller file, then by number of callers, name and file.
- A symbol's callers are sorted with test files last, then by the file's rank, path and line.
- A symbol lists at most 20 callers (`MAX_CALLERS_PER_SYMBOL`). Its count and the total include the rest, but their endpoints and cron jobs aren't listed.
- The total of callers is the sum of the symbols' counts. An endpoint or cron job reached from several symbols counts once.

## The card

It is on the Overview tab, between the Intent card and the description. A slow or failed map doesn't block the page.

- **Title row:** the indexed commit, the rebuild button and, when there are callers, "Graph".
- **Totals:** changed symbols, callers, endpoints and cron jobs. Without changed symbols they are hidden.
- **Symbols with callers:** each shows its callers as `file:line`, then its endpoints, then its cron jobs, which look different. Above 20 callers its header says "20 of N callers".
- **Symbols without callers:** one block with their number, which opens to their names, files and kinds.
- **Prior PRs touching these files:** see [Prior PRs](#prior-prs).

A `file:line` opens that line on GitHub in a new tab, at the indexed commit. Without a known commit it is plain text.

### What is open at the start

- With 20 listed callers or fewer, all symbols with callers are open. Otherwise only the first one is.
- The blocks for symbols without callers and for prior PRs are closed.
- A list shows 10 endpoints, 10 cron jobs or 3 shared files, then "N more".
- The symbols the user opened or closed stay so when the map reloads.

## The graph

- "Graph" opens a dialog that fills the window except for a margin, with the page behind it blurred. A large graph scrolls in both directions under fixed column headings, and a small one is centered.
- Four columns: symbols, caller files with their callers inside, endpoints and cron jobs. Each heading has a count. An empty column says "None found".
- A line from a symbol goes to a caller. A line to an endpoint or a cron job starts at the caller's file and means it is reached through that file, as the legend says. No line joins an endpoint and a cron job.
- With two or more symbols with callers, a selector shows all of them or one. It starts on all with 20 listed callers or fewer, otherwise on the first symbol.
- Pointing at a box, or focusing it with the keyboard, keeps its paths and fades the rest. Nothing moves.
- A box's tooltip gives its full text, and for a symbol also its kind and file.
- Callers and caller files open on GitHub, at the indexed commit.
- The graph closes with Escape, the close button or a click outside it. Focus stays inside and then returns to "Graph".
- A reload keeps the chosen symbol if it still has callers. A reload without callers closes the graph.

## Prior PRs

- Up to 10 merged PRs that changed the same files, newest first: number, title, author, merge date, shared files and a link to GitHub.
- The 20 files with the most changed lines are checked, in the last 10 commits of each file on GitHub's default branch. If the PR has more files, the block says so.
- The current PR is left out. For a merged PR, only PRs merged before it are listed.
- The block loads on its own, so it never delays the map. It says when there are no prior PRs or no GitHub token. When GitHub fails or doesn't answer, it offers "Try again".

## States

| State | What the card shows |
|---|---|
| Loading | a placeholder |
| The map can't be loaded, also on a database error | a message with "Try again" |
| No saved changed files | that there is nothing to map |
| No indexed symbols in the changed files | a message, which adds "Some may be missing." if the map is incomplete |
| Symbols, but no callers | their number, "no downstream callers found", and the block with their names |
| Callers found | the list |

If a later reload fails, the map stays. After a new commit or another list of files, the error shows above the old map.

### Incomplete map

The map is incomplete when the index is, when a changed code file isn't in the index, or when not all of the PR's files are saved. A warning then shows next to whatever was found:

- the reason, if the index is incomplete:

  | Reason | When |
  |---|---|
  | `flag_off` | indexing is switched off |
  | `index_failed` | indexing the repository failed |
  | `index_partial` | the index is partial, or was built by an older indexer version |
  | `repo_too_large` | the repository has more than 5,000 files, so only part of it is indexed |
  | `no_data` | the repository isn't indexed |

- "N changed code files aren't in the index"
- "The map covers X of Y changed files"

"No callers" is then never stated as a fact: the message says some may be missing, and the totals show only the number of symbols. The block for symbols without callers says the same.

## Rebuild index

The button rebuilds the index from the newest code of the default branch. An index that isn't `full` is rebuilt in full, also without new commits.

- It is in the warning when a rebuild can make the map more complete: the index is incomplete, or a changed code file isn't in it. Otherwise it is in the title row.
- It doesn't show when indexing is switched off.
- While it runs, the button is disabled and "Rebuilding…" replaces the commit.
- When it ends, every loaded map reloads.
- After 3 minutes the page stops waiting, reloads the maps once and says that the rebuild may still be running.
- If it can't be started, the card says so.

## MCP tool

`get_blast_radius` takes `repo` and `pr`, refuses other arguments and is marked read-only. It returns the same map as the card, without the prior PRs.

- Before reading the map, it has DevDigest sync the repository's PR list and load the PR from GitHub, which saves its current files.
- The answer has the indexed commit, the totals, the symbols with their callers, endpoints and cron jobs, and the symbols without callers with their files.
- It lists at most 30 symbols with callers, the highest-ranked first, and 100 symbols without. The totals cover all of them.
- Notes say why the map may be incomplete, why it is empty and what was left out.
- An unknown PR gives an error that names some known PR numbers.

## API

| Route | What it returns |
|---|---|
| `GET /pulls/:id/blast` | the `BlastRadius` contract, plus totals, `degraded`, `reason`, the indexed commit and the coverage of the PR's files |
| `GET /pulls/:id/history` | the `PrHistory` contract, plus the numbers of checked and all files |

Both answer 404 for a PR that is unknown or belongs to another workspace, and 422 for an id that isn't a UUID. `history` also answers 400 without a GitHub token, 502 when GitHub fails and 429 above 30 requests a minute.

## Known limits

- **Symbols the PR adds aren't listed,** and symbols it removes still are, until the index is built from a commit with that change.
- **Files the PR adds or renames aren't in the index** until it is rebuilt from a commit that has them. Callers of a renamed file's old path are missing.
- **Some changed code files always count as "not in the index":** those in folders that are never indexed, such as `vendor/` and `dist/`, and files over 400 KB. A rebuild can't change that, but the card still offers one.
- **Only JavaScript and TypeScript files are indexed.**
- **Imports through a path alias aren't followed.** Callers that import through one, such as `@/` in DevDigest's `client/`, are missing.
- **Calls through an interface aren't found.** A file that imports only an interface, such as a service that uses its `ports.ts`, isn't listed as a caller of the class behind it.
- **Passing a symbol as a value, or using it only as a type, isn't a call,** so it makes no caller.
- **An endpoint or cron job in a comment after code,** or in a block comment without leading stars, still counts.
- **The graph's caller count can differ from the card's.** The graph counts its boxes, so callers above the limit aren't in it.
- **Prior PRs can be missed.** Only merged ones are listed, found through the last 10 commits of the 20 most changed files.
- **At most 100 files of a PR are saved.**
- **The map can be emptier while a rebuild runs,** and isn't marked incomplete for that.
- **A rebuild that can't download the code isn't reported as failed,** for example for a repository whose default branch isn't `main`. The card waits 3 minutes and then says the rebuild may still be running.

Open technical points are in the [backend refactoring backlog](../../server/docs/refactoring-backlog.md).

## Code and tests

- Server: `server/src/modules/blast/`, the index reads in `server/src/modules/repo-intel/`, endpoints and cron jobs in `server/src/adapters/codeindex/extract.ts`
- Client: `client/src/domains/blast/` and `BlastRadiusCard` in `client/src/app/repos/[repoId]/pulls/[number]/_components/`
- MCP: `mcp-server/src/tools/get-blast-radius.ts`, `mcp-server/src/blast-answer.ts`
- `server/test/blast-helpers.test.ts`, `server/test/blast.it.test.ts`, `server/test/repo-intel-blast.test.ts`, `server/test/repo-intel-resolve.it.test.ts`, `BlastRadiusCard.test.tsx`, `mcp-server/test/blast-answer.test.ts`
