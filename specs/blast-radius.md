# Blast Radius

- **Status:** implemented

Only rules added or changed since 2026-12-29 have an ID, such as AC-1.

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
- **AC-30:** IF the request to GitHub for the prior PRs fails, or its answer has the wrong form, THEN the server shall write one line to its log with the PR's ID, its own text for the error and, of the cause, only the kind of error, its message, the HTTP status or the code of a network error, and what GitHub or the check of its answer reported. The log line shall never contain the GitHub token, the whole request or response, or their headers, and the API's answer shall contain only the server's own text.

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
  | `index_failed` | a rebuild failed, or a restart of the API interrupted it, and the old index was damaged, so the map is empty (AC-10) |
  | `index_partial` | the index is partial, or was built by an older indexer version |
  | `repo_too_large` | the repository has more than 5,000 files, so only part of it is indexed |
  | `no_data` | the repository isn't indexed |

- "N changed code files aren't in the index"
- "The map covers X of Y changed files"

"No callers" is then never stated as a fact: the message says some may be missing, and the totals show only the number of symbols. The block for symbols without callers says the same.

## Rebuild index

The button starts a re-sync: the server downloads the newest code of the default branch into the clone, then rebuilds the index from it. An index that isn't `full` is rebuilt in full, also without new commits.

- It is in the warning when a rebuild can make the map more complete: the index is incomplete, or a changed code file isn't in it. Otherwise it is in the title row.
- It doesn't show when indexing is switched off.
- While it runs, the button is disabled and "Rebuilding…" replaces the commit.

### How a rebuild ends

- **AC-1:** WHEN a rebuild succeeds, or fails as "Index build failed", the page shall reload every loaded map.
- **AC-2:** WHEN the index was built but is incomplete, the rebuild shall count as a success: no red alert, only the warning under [Incomplete map](#incomplete-map).
- **AC-3:** IF a rebuild hasn't ended after 3 minutes, THEN the page shall stop waiting, reload the maps once and show "The rebuild is taking longer than 3 minutes. It may still be running, so reload the page later."
- **AC-4:** IF a rebuild can't be started, THEN the card shall show "The rebuild couldn't be started."
- **AC-5:** IF a rebuild fails, THEN the card shall show the text for its reason, except as [Known limits](#known-limits) says:

  | Reason | When | Text |
  |---|---|---|
  | Download failed | GitHub can't be reached or refuses access, the default branch can't be found, or the new code can't be put in place | "The rebuild failed: the code couldn't be downloaded. Check your connection and the GitHub token in Settings." |
  | Not cloned | the repository isn't cloned yet, or its clone was deleted from disk | "The rebuild failed: the repository isn't cloned yet. If you just added it, wait a moment. Otherwise, use the refresh button on the pull request list to clone it." |
  | Index build failed | the new code is in place, but no index could be built from it, or DevDigest itself failed before the download, for example on a database error | "The rebuild failed: the index couldn't be built." |

- **AC-6:** The card shall show the texts of AC-3 to AC-5 in a red alert, below the totals and the warning and above the list of symbols, and announce it to screen readers. No toast shall repeat that the rebuild failed, couldn't be started or took too long.
- **AC-29:** IF a rebuild failed as "Index build failed" and the map on screen then can't be reloaded, because the server can't be reached or answers with a server error, THEN the page shall show an error toast.
- **AC-7:** The alert shall stay until the user starts another rebuild or reloads the page. After the user leaves the page, it is kept for 5 minutes.

### What a failed rebuild leaves behind

- **AC-8:** IF the download fails, THEN the server shall leave the clone and the saved index as they are, so the map and its commit stay. AC-28 is the only exception, and only for the clone.
- **AC-28:** IF writing the new files into the clone stops halfway, for example because the disk is full, THEN the server shall put the old commit back if it can. If it can't, the clone can hold old and new files until the next successful re-sync.
- **AC-27:** IF the clone was deleted from disk, the whole folder or only its `.git`, THEN the re-sync shall fail as "Not cloned", and the old map and its commit shall stay.
- **AC-9:** IF the index build fails after the download, THEN the server shall keep the new code in the clone.
- **AC-10:** IF the index build fails, or a restart of the API interrupts it, after it began to replace the old index, THEN the map shall be empty with the reason `index_failed` and no indexed commit, also in the MCP tool, except as [Known limits](#known-limits) says. The card then shows the warning "Indexing the repository failed.", "Indexed commit unknown" and the rebuild button.
- **AC-11:** IF a rebuild fails as "Index build failed" before it began to replace the old index, also before the download, THEN the old map and its commit shall stay.
- **AC-12:** WHEN a rebuild follows a failure or an interruption of AC-10, the server shall rebuild the index in full, except as [Known limits](#known-limits) says.

### Default branch

- **AC-13:** WHEN a re-sync runs, the server shall ask GitHub for the repository's current default branch and download the code of that branch, also when the branch was renamed or isn't `main`. Some renames are an exception, see [Known limits](#known-limits).
- **AC-14:** WHEN a re-sync has downloaded the code, the server shall save the name of that branch as the repository's default branch.
- **AC-15:** IF GitHub doesn't name a default branch, THEN the re-sync shall fail as "Download failed", and never use the saved branch instead.
- **AC-16:** WHEN a new repository has been cloned for the first time, the server shall save its real default branch.
- **AC-25:** IF GitHub names a new default branch, but the download then fails, THEN the server shall keep the old name saved until a download works.
- **AC-26:** IF the default branch of a new repository can't be found after the first clone, THEN adding the repository shall still succeed, with `main` saved until the next successful re-sync corrects it.

A repository that was added earlier can have `main` saved until its next re-sync.

### Two rebuilds at once

- **AC-17:** WHILE a re-sync of a repository is running and was started at most 3 minutes ago, WHEN another one is requested, the server shall start no second one and answer with the ID of the running one. Both pages then show the same result, except as [Known limits](#known-limits) says.
- **AC-18:** WHILE a re-sync of a repository is running and was started more than 3 minutes ago, WHEN another one is requested, the server shall start a new one with its own ID.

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
| `POST /repos/:id/resync` | 202 at once, with the ID of the re-sync. It runs in the background |
| `GET /repos/:id/index-state` | the state of the saved index, plus the repository's latest re-sync |

The first two answer 404 for a PR that is unknown or belongs to another workspace. All four answer 422 for an id that isn't a UUID. `history` also answers 400 without a GitHub token, 502 when GitHub fails and 429 above 30 requests a minute.

- **AC-19:** IF the repository is unknown or belongs to another workspace, THEN `POST /repos/:id/resync` and `GET /repos/:id/index-state` shall answer 404, and no re-sync shall start.

### Reading the result of a re-sync

Any client can do this, not only the card.

- **AC-20:** `POST /repos/:id/resync` shall return the ID of the re-sync. An answer without an ID means that it couldn't be started.
- **AC-21:** `GET /repos/:id/index-state` shall return the re-sync that was started last: its ID, its state (running, done or failed) and, only when it failed, one of the three reasons of AC-5. Without a known re-sync this part is empty. The other fields stay as they are.
- **AC-22:** The state shall be "running" from the request until the work has really ended, also when the server's own limit of 2 minutes for background jobs has passed. A failure after that limit is still reported as "failed".
- **AC-23:** The page shall take a result only from the re-sync with the ID it got from `POST`. WHILE the answer shows another one or none, or can't be read, it shall keep waiting, up to the 3 minutes of AC-3.
- **AC-24:** The server shall send only the reason of a failure, never the original error, because that can contain local paths. The original error goes to the server's log.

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
- **A rebuild that a restart of the API interrupts isn't reported as failed.** The card waits 3 minutes and then says the rebuild may still be running. The map can then be empty (AC-10).
- **Some renames of the default branch break the rebuild.** Git can't keep two branch names in one clone if one is the start of the other, followed by a slash. So a rename from `dev` to `dev/main`, or the other way round, makes every rebuild fail as "Download failed", and the old map stays. Deleting the clone's folder and pressing the refresh button on the pull request list repairs it.
- **Another page can hide a page's result.** The server keeps only the latest re-sync of a repository. If another page starts a new one before a page has read its own result, that page waits until its 3 minutes are over (AC-3), and doesn't show how its rebuild ended. This can also happen when both pages shared that rebuild (AC-17). After a reload, the page shows the current map.
- **Two index builds of one repository at once can save a wrong map as complete.** Builds start after a first clone, with the refresh button and with "Rebuild index", and any two that overlap can do this, for example two refreshes in a row or two rebuilds (AC-18). If one of them fails, or a restart of the API interrupts it after the other has saved its result, the map can miss callers and still count as complete, so it isn't empty (AC-10) and the next rebuild isn't a full one (AC-12). If a re-sync changes the code while a build reads it, the map can mix two commits. The refresh button on the pull request list repairs it when nothing else runs, because it builds the index in full after its download. "Rebuild index" often doesn't: it leaves a complete index as it is without new commits, and otherwise usually reads only the changed files.

Open technical points are in the [backend refactoring backlog](../server/docs/refactoring-backlog.md).

## Code and tests

- Server: `server/src/modules/blast/`, the index reads in `server/src/modules/repo-intel/`, endpoints and cron jobs in `server/src/adapters/codeindex/extract.ts`, the request for the prior PRs in `server/src/adapters/github/`
- Client: `client/src/domains/blast/` and `BlastRadiusCard` in `client/src/app/repos/[repoId]/pulls/[number]/_components/`
- MCP: `mcp-server/src/tools/get-blast-radius.ts`, `mcp-server/src/blast-answer.ts`
- `server/test/blast-helpers.test.ts`, `server/test/blast-service.test.ts`, `server/test/blast.it.test.ts`, `server/test/repo-intel-blast.test.ts`, `server/test/repo-intel-resolve.it.test.ts`, `server/test/repo-intel-facade-degraded.test.ts`, `server/test/extract.test.ts`, `BlastRadiusCard.test.tsx`, `BlastGraphModal.test.tsx`, `utils.test.ts` and `queries.test.ts` in `client/src/domains/blast/`, `mcp-server/test/blast-answer.test.ts`, `mcp-server/test/get-blast-radius.test.ts`
- Prior PRs: `server/test/github-pulls-touching-files.test.ts`, `server/test/blast-history-log.test.ts`, `PriorPulls.test.tsx`
- Re-sync: `client/src/lib/hooks/repo-intel.ts` with `repo-intel.test.tsx`, `page.test.tsx` of the PR page, `server/test/repo-intel-resync.test.ts`, `server/test/repo-intel-resync.it.test.ts`, `server/test/repo-intel-resync-tracker.test.ts`
- Index builds: `server/test/indexer-pipeline.test.ts`, `server/test/repo-intel-index-builds.test.ts`
- Clone and default branch: `server/test/git-adapter-safety.test.ts`, `server/test/repos-clone-job.test.ts`, `server/test/repos-clone-job.it.test.ts`

## Changelog

- 2026-12-29 - added AC-1 to AC-12, removed the known limit about failed downloads - a rebuild that fails shows a red alert with its reason, and a damaged index gives an empty map - a failure looked like a slow rebuild, and a repository that isn't cloned counted as a success
- 2026-12-29 - added AC-13 to AC-16, AC-25, AC-26 - the real default branch comes from GitHub and is saved - re-sync worked only for `main`
- 2026-12-29 - added AC-17, AC-18 - a second re-sync joins the running one - two at once could block each other and report a false failure
- 2026-12-29 - added AC-19 to AC-24 - a client can read the result of its re-sync, and both endpoints answer 404 for a repository of another workspace - no endpoint returned the failure, and the workspace wasn't checked

These changes came from the review before planning:

- 2026-12-29 - added AC-27, changed AC-5 - a clone that was deleted from disk counts as "Not cloned", and that text tells the user to wait after adding a repository - this case was missing, and a new repository may still be cloning
- 2026-12-29 - changed AC-1, AC-5, AC-11 - a failure of DevDigest itself before the download counts as "Index build failed" - it had no reason
- 2026-12-29 - added AC-28, changed AC-8 - the server puts the old commit back if writing the new files stops halfway - AC-8 couldn't be kept in this case
- 2026-12-29 - changed AC-10, AC-12 - they also apply when a restart of the API interrupts the index build - a damaged index could still count as complete

These changes came from the code review:

- 2026-12-29 - changed AC-13, added a known limit - some renames of the default branch make every rebuild fail - git can't keep both names in one clone, and AC-13 had no exception
- 2026-12-29 - changed AC-5, AC-17, added a known limit - a page can miss how its rebuild ended when another page starts a new one - the server keeps only the latest re-sync, and AC-5 and AC-17 had no exception
- 2026-12-29 - changed AC-10, AC-12, added a known limit - two index builds of one repository at once can save a wrong map as complete - both replace the same data, and AC-10 and AC-12 had no exception
- 2026-12-29 - added AC-29, changed AC-6 - no toast repeats the alert, but a failed reload of the map after "Index build failed" shows one - the old map stays and may be wrong, and AC-6 could be read as "no toast at all"
- 2026-12-29 - added AC-30 - prior PRs that can't be loaded write one log line, without the GitHub token - the code did this already, but the spec didn't say what the line may contain
