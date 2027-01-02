# Data flow

How data gets from the API to the screen and stays up to date. For the route map, see [`../README.md`](../README.md).

## The path

Component → hook in `src/lib/hooks/` → `api` in `src/lib/api.ts` → Fastify API.

Requests with a new query key use `src/domains/<domain>/` instead of `src/lib/hooks/`: component → `queries.ts` or `mutations.ts` → `service.ts` → `api`. See the `frontend-architecture` skill.

- `apiFetch` is the only place that calls `fetch`. It turns network and HTTP failures into an `ApiError` with a `status`; 0 means the API can't be reached.
- TanStack Query caches the results. Defaults in `src/lib/providers.tsx` (`createQueryClient`): data counts as fresh for 30 seconds, one retry, no reload when the window gets focus.

## Main query keys

| Key | Data | Reloads by itself |
|---|---|---|
| `["pulls", repoId]` | PR list | every 60 seconds, and on window focus if older than 30 seconds |
| `["pull", prId]` | PR details | no |
| `["reviews", prId]` | reviews with their findings | no |
| `["smart-diff", prId, headSha, paths]` | the PR's files grouped by role | no, but a new commit or another list of files changes the key |
| `["blast", prId, headSha, paths]` | what the PR's changed files may affect | no, but a new commit or another list of files changes the key, and a rebuild of the index reloads it. `useBlastRadius` keeps the PR's last map on screen while a new key loads or fails |
| `["pr-history", prId, headSha, paths]` | merged PRs that changed the same files | no; fresh for 5 minutes, and a new commit or another list of files changes the key |
| `["pr-runs", prId]` | all runs, for the Timeline | every 4 seconds while one of them is active |
| `["pr-active-runs", prId]` | active runs only | every 4 seconds while there are any |
| `["run-trace", runId]` | one run's trace | no |
| `["repo-intel-state", repoId]` | index status | every 1.5 seconds, if the caller asks for it |
| `["skills"]` | skill list, with agent counts | no |
| `["skill", skillId]` | one skill | no |
| `["skill-versions", skillId, "list"]` | a skill's version history | no |
| `["skill-versions", skillId, version]` | one version, with its body | no |
| `["agent-skills", agentId]` | an agent's skills, in prompt order | no |
| `["conventions", repoId]` | convention candidates and the last scan | no |
| `["pr-intent", prId]` | the PR's intent, and whether it is outdated or being prepared | every 4 seconds while `is_generating` is true |
| `["pr-brief", prId]` | the PR's brief, and whether it is outdated or being generated | every 4 seconds while `is_generating` is true, when the browser tab becomes visible again, and when the title, description or newest commit on the page changes. Always stale, so it also reloads when the Overview tab opens. It is read without a network too |
| `["project-context", repoId, "documents"]` | the repository's documents with their tokens and agent counts, the commit of the local copy and the search pattern | every 5 seconds while `is_cloned` is false and the page or an open Context tab shows it. Also stale at once, so it reloads when a component that reads it mounts |
| `["project-context", repoId, "text", path]` | one document's text | no, stale at once |
| `["project-context", repoId, "attachments"]` | the documents of every agent and skill in this repository | no, stale at once |

## What an action refreshes

| Action | Refreshed keys |
|---|---|
| Start a review | `pr-active-runs`, `reviews`, `pr-intent` |
| All active runs end | `pr-active-runs`, `pr-runs`, `reviews`, `pr-intent`, and `pull`, because the review also refreshes the PR. A new commit comes with `pull`, and with it new groups |
| Generate the intent | `pr-intent` (set from the response; reloaded when it fails), `pull` when it succeeds, because the server also refreshes the PR |
| Generate the brief | `pr-brief` (set from the response; reloaded when it fails), then `pull` and, once that reload has ended, also when it failed, `pr-intent`. Both after a success and after a failure, because the server refreshes the PR at the start of a generation, so also before one that fails, but not when it refused the request or never got it; the intent is compared with the saved PR, which the reload of `pull` updates. After a failure these two reloads show no toast, and the button doesn't wait for them. The PR page owns the generation, so its error stays on every tab until a new one starts or the page shows a brief that was generated after the failed request started (the server saves it also when the connection broke); after the user leaves the page, it is kept for 5 minutes |
| Accept or dismiss a finding | `reviews` |
| Delete a run | `pr-runs`, `reviews` |
| Delete a review | `reviews` |
| Refresh a repo | `repos`, `pulls` |
| The documents list first says that the repository is cloned, or turns from not cloned to cloned | `repos`, because the server saves the real default branch together with the clone. A failed reload shows no toast |
| Rebuild the index | `repo-intel-state`, and depending on how it ends `repos` and every loaded `blast` map: see [Rebuild the index](#rebuild-the-index) |
| Create a skill | `skills` |
| Update, check or delete a skill, or restore a version | `skills`, the skill's `skill-versions`, every `agent-skills`, `agents`, and everything under `["project-context", repoId]` of the active repository; `skill` is set from the response. On delete, `skill` and `skill-versions` are removed, or only marked stale while a page shows them (`forgetDeletedData` in `src/lib/query-cache.ts`) |
| Scan conventions, or change one | `conventions` (set from the response; reloaded when it fails) |
| Save an agent's skills | `agent-skills` (set from the response), `agents`, `skills`, and everything under `["project-context", repoId]` of the active repository, because the agent's documents include those of its active skills |
| Delete an agent | `agents`, and everything under `["project-context", repoId]` of the active repository, because the documents count the agents that have them |
| Save the documents of an agent or a skill, or the "Attach to…" dialog | the repository's `attachments` (set from the response) and `documents`, because the agent counts change |
| Re-sync from the Project Context page or a Context tab | everything under `["project-context", repoId]`, however it ends. `repo-intel-state`, `repos` and the `blast` maps reload as after [Rebuild the index](#rebuild-the-index), but `repos` also after the time limit |

None of the review actions refresh `pulls`. After a review, the PR list can show old values until its next reload.

### Rebuild the index

The rebuild reads `repo-intel-state` every 2 seconds until it says how the re-sync with its ID ended. After 3 minutes it gives up, also while a request is still open. The PR page owns the rebuild, so its error stays on every tab; after the user leaves the page, it is kept for 5 minutes.

| How it ends | `repos` (it can change the default branch) | `blast` maps | Toast if one of these two reloads fails |
|---|---|---|---|
| Success | reloaded | reloaded (`onRebuilt`) | yes |
| Failed index build | reloaded | reloaded (`onFailed`), because the index can be damaged | yes for the maps, no for `repos` |
| Failed download, or not cloned | reloaded | not reloaded | no |
| It couldn't be started | not reloaded | not reloaded | - |
| Time limit, so the job may still be running | not reloaded | reloaded once (`onTimedOut`) | no |

"No toast" holds for a query that is on screen. One that isn't, such as the map while the user is on another tab, is loaded when the user returns, with its normal toast.

The repository's documents come from the same local copy, so everything under `["project-context", repoId]` reloads together with the maps.

The rebuild doesn't wait for `repo-intel-state` and `repos` to reload, only for the maps and documents, and after the time limit not for those either.

"Re-sync" on the Project Context page and the Context tabs starts the same job with the same time limit. It is the same mutation, so every button of one repository shows the same run. It reloads the documents however the run ends, also when it couldn't be started.

A repository opened by its address (`/repos/:repoId/...`) becomes the active one, once it is in the loaded list. It is stored in `localStorage` under `dd-repo`, as a choice in the repository switcher is, and pages without a repository in their address use it.

## Live log

1. `usePrActiveRuns` finds the active runs. They come from the server, so the live log survives a page reload.
2. `useRunEvents` opens one `EventSource` per run on `/runs/:id/events`.
3. When all streams are closed, `RunStatus` calls `onDone`, and the page reloads the active runs.
4. When the list of active runs becomes empty, `useOnRunsEnded` refreshes the data once, on every tab. Without a live log, the 4-second polling notices the end.

## Errors

- A failed action shows a toast, unless its page shows the error itself: such a mutation sets `meta.showsOwnError` (`src/lib/mutation-errors.ts`). Today the conventions scan, the intent card, the brief generation, the index rebuild, the re-sync and the saves of attached documents do.
- A failed load shows a toast only if the API can't be reached or returns a 5xx error. Other errors, such as 404, are left to the component. A query whose component shows every error itself sets `meta.showsOwnError` too and never shows a toast. Today the prior PRs, the brief and the three project context queries do. A single reload can be silent too: pass `SILENT_RELOAD_OPTIONS` to it, as the reload of `repos` after a failed rebuild and the reload of the maps after the time limit do.
- Errors inside a review run arrive through the live log and also show a toast.

## State in the URL

| Page | Parameter | Meaning |
|---|---|---|
| PR list | `?status` | filter; `needs_review` by default |
| PR details | `?tab` | `overview` (default), `findings` (labelled "Agent runs") or `diff` (labelled "Files changed") |
| PR details | `?trace` | id of the run whose trace is open |
| PR details | `?order` | order of the files on Files changed; Smart order (by role) by default, or `original` |
| Agent editor | `?tab` | editor tab; `config` by default, `skills` or `context` |
| Skill editor | `?tab` | `config` (default), `preview`, `context` or `versions` |
| Project Context | `?doc` | path of the open document. Without it, the first document is shown and written here (`router.replace`), so a re-sync keeps it. If it isn't in the list, the first document is shown and the address stays, so the named one opens again when a later reload has it |
| Conventions | `?tab` | `pending` (default), `accepted` or `rejected` |
