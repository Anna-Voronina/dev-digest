# Backend refactoring backlog

Fixes the places where the backend loses data or reports a false success, then moves the older modules to the structure in the `onion-architecture` skill (`.claude/skills/onion-architecture/SKILL.md`). Covers `server/` and `reviewer-core/`. Nothing here is started.

- Do the items in order. One item is one PR, unless it says otherwise.
- Bug fixes and code moves go in separate PRs.
- Write the missing test first, then change the code.
- Every PR passes `pnpm typecheck`, `pnpm check:layers` and all tests. For a `reviewer-core` change, run its tests too.
- After removing import violations, run `pnpm check:layers:update` and update `layer-map.md` in the skill.
- When an item is done, remove it here and correct the docs and `INSIGHTS.md` entries that described the old behavior.
- ✔ = reproduced in a test copy on 2026-12-20. Everything else comes from reading the code. Sizes (S, M, L) are estimates. Violation counts were taken on 2026-12-20.

## Phase 1: wrong results and lost money

These change behavior.

### 1. Cancel really cancels (M) ✔

- **Problem:** a cancelled run keeps going and flips back to `done`. `RunBus.complete` deletes the cancel flag right after `cancelRun` sets it, and `completeAgentRun` overwrites any status. Queued agents still start.
- **Fix:**
  - `platform/sse.ts`: `complete` keeps the flag. The executor releases it when the run really ends. Set it only if the run was still `running`.
  - `run-executor.ts`: check again right after `reviewPullRequest` returns. A single-pass review has only one check, before its only model call.
  - `run.repo.ts`: `done` and `failed` never overwrite `cancelled`.
- **Tests:** cancel during the model call, cancel a queued agent, cancel and then fail to load the diff, and a `RunBus` unit test.
- **Docs:** the status table and "Known problem" in `review-run-lifecycle.md`.
- **Not included:** the model call in progress still finishes and is billed. Stopping it needs an `AbortSignal` in `StructuredRequest`, in both copies of `@devdigest/shared`.

### 2. No review on an empty diff (S) ✔

- **Problem:** with no diff, the model is still called, and the run ends as `done` with score 100 and marks the PR as reviewed.
- **Fix:** fail the run with a clear reason when the diff has no files. Log when `diff-loader.ts` uses the saved files instead of `git diff`: today the error is dropped.

### 3. Complete diffs (M) ✔

- **Problem:** clones have depth 1 and the PR head is never fetched, so `git diff base...head` fails and reviews use the saved `pr_files`. Those stop at 100 files, and files without a patch are skipped without a word.
- **Fix:** load every page in `listFiles` and `listCommits`. Review a PR with skipped files anyway, with a visible warning that names them (decided 2026-12-20).
- **Reproduced:** the failing `git diff`. The 100-file limit comes from the code.

### 4. Finish a run in one transaction (M, after item 1) ✔

- **Problem:** the review, findings, reviewed commit, run and trace are five separate writes. If saving the trace fails, a paid, successful run becomes `failed` and its cost is lost. If saving the findings fails, an empty review stays and hides the agent's earlier findings.
- **Fix:** one repository method saves the first four in a transaction, and only if the run is still `running`. Save the trace afterwards, so it can't fail the run.
- **Tests:** a failure at each write.

### 7. Keep stored keys (S) ✔

- **Problem:** `LocalSecretsProvider` treats an unreadable file as empty. After a typo in the file, saving one key deletes the others.
- **Fix:** treat only a missing file as empty, and throw a `ConfigError` for anything else. Write to a temp file, rename it, then update the cache.

### 8. Refresh moves the index forward (S)

- **Problem:** `POST /repos/:id/refresh` only fetches, so the clone stays at its old commit and the index doesn't move forward.
- **Also:** the project documents come from the same files, so reviews get the old ones until a re-sync (`specs/2026-12-29-project-context.md`).
- **Fix:** make refresh advance the clone, as re-sync does.

### 21. A rebuild while a deleted clone is cloned again (S)

- **Problem:** pressing "Rebuild index" while the refresh button clones a deleted clone again can disturb that clone: `.git` already exists, and `clonePath` is still saved.
- **Fix:** clone into a temporary folder and rename it.

### 22. A removed repository keeps its clone (S)

- **Problem:** removing a repository keeps its clone folder. After it is added again, the "first" clone is only a fetch with the old branch. If the default branch was renamed in between, the fetch fails and the repository stays "Not cloned", or the index is built from the old branch.
- **Also:** without a rename too, the clone keeps the files of its old commit, so reviews get old project documents until a re-sync.
- **Fix:** delete the clone folder when the repository is removed, or update the branch and the files of an existing clone as re-sync does.

### 23. A leftover git lock file (S)

- **Problem:** a leftover `.git/index.lock`, for example after git was stopped, makes every re-sync fail as "Download failed" until the file is deleted by hand. A reset that is killed leaves this lock too, so the old commit can't be put back (AC-28 in `specs/blast-radius.md`), and the clone keeps old and new files until the lock is deleted.
- **Fix:** remove a lock file that no running git command of ours holds.

### 24. The base branch name in `git diff` (S)

- **Problem:** the PR's base branch name goes into `git diff` without a check for a leading `-` (`modules/reviews/diff-loader.ts`, `diff` in the git adapter). Not confirmed as an attack.
- **Fix:** put `--end-of-options` before the range, or refuse such a name.

### 25. Git commands have no time limit (M)

- **Problem, local commands:** a local git command that never ends blocks later re-syncs of that clone until the API restarts (`runInTurn` in the git adapter).
- **Problem, downloads:** a re-sync whose download hangs can keep `.git/shallow.lock`. Every later re-sync of that clone then fails as "Download failed", also the new one that may start after 3 minutes (AC-18 in `specs/blast-radius.md`).
- **Also:** the refresh button's plain `git fetch` (`clone`) doesn't wait for a re-sync that works in the same clone. No test covers this.
- **Fix:** a time limit for git commands that ends the process.
- **Decide first:** how long a download may take, because the first clone of a very large repository can be slow.

### 26. A first clone that stopped halfway (S)

- **Problem:** if git stops while it writes the files of the first clone, for example on a full disk, the folder keeps a complete `.git` with only some of the files. The refresh button then only fetches, and the index of the half-written files is saved as `full`.
- **Fix:** put the files of `HEAD` back in that case, in the same turn as `sync`.

### 20. Right callers in the Blast Radius map (M)

- **Problem, wrong callers:** calls are matched by name only, and a method is also saved under its bare name. In a file that imports the class's file, also through an index file, `rows.filter(...)` on an array counts as a call to the class's own `filter`.
- **Problem, wrong names:** `findEnclosingName` in `repo-intel/helpers.ts` takes the closest symbol above the line, even if it has already ended. Calls at the top level of a file get the name of the function above them, and separate callers can be merged into one.
- **Fix:**
  - *Callers:* in `resolveReferences` in `repo-intel/repository.ts`, for a match through an index file or a type-only import, also check that the file imports that symbol or its class.
  - *Names:* use the symbol's last line, which the index already saves as `end_line`, and skip symbols that end before the call. Without a function around the call, use the file's name.
- **Tests:** neither problem was reproduced yet, so start with a test that fails.
- **Spec first:** `specs/blast-radius.md` describes both rules as they are now. If one changes, `spec-creator` updates the spec before the code.

### 28. A token in the errors of other GitHub requests (S)

- **Problem, log:** other GitHub requests log the raw Octokit error (`modules/pulls/routes.ts`, lines 80, 113, 236 and 308). `modules/polling/routes.ts` (lines 28-29) has no `catch`, so a failed `listPullRequests` reaches the global handler, which logs the raw error too (`app.ts`, line 195).
- **Problem, answers:** line 342 of `modules/pulls/routes.ts` puts the error's message into the answer, and line 343 sends its name and message again in `details` (`String(err)`). A failed key check returns its message too (`modules/settings/routes.ts`, line 103), and hides only a typed key, exactly as typed: not a stored key, and not one typed with a `Bearer ` or `token ` prefix.
- **Why it matters:** the message of a refused header value quotes it, so a token with a line break inside can reach the log or the page. Only the request for the prior PRs is safe: the adapter gives out just a summary of the error, without the token (`adapters/github/history-error.ts`).
- **Possible fix:** hide the token in one place for every method of `OctokitGitHubClient`, in the message, the stack and the cause.

### 29. The used up GraphQL limit in the request for prior PRs (S)

- **Problem:** when GitHub's GraphQL request limit is used up and resets later than about 10 seconds, the card still says "GitHub didn't answer the request", and the log names a timeout.
- **Cause:** Octokit's throttling plugin holds the request until the reset and retries it once, also with `request: { retries: 0 }`. Our `HISTORY_TIMEOUT` ends the wait first (`findPullsTouchingFiles` in `adapters/github/octokit.ts`).
- **Also:** the held retry is probably still sent after the reset, although nobody waits for it.
- **Possible fix, not tried:** stop the plugin from retrying this one request.

### 30. A limit for attached documents over all model calls (S)

- **Problem:** with one call per file, all attached documents are sent again for every changed file (the loop over `chunks` in `reviewer-core/src/review/run.ts`). The PR's author controls the number of files, and the total of the documents has only a warning in the UI, so a large PR can cost far more than expected.
- **Fix:** a hard limit for the document tokens × the number of model calls.
- **Decided:** left for now (2026-12-30).
- **Decide first:** the limit, and what a run does above it.
- **Spec first:** `specs/2026-12-29-project-context.md` says that the total has no limit, so `spec-creator` updates it before the code.

### 31. Symlinks in a clone with a damaged `.git` (S)

- **Problem:** if `.git` lacks `HEAD`, `objects` or `refs`, `listSymlinkPaths` in `adapters/git/simple-git.ts` takes the folder as one without git, so it reports no symlinks. A file that git stored as a symlink is then listed as a document, and its text is only the link's target path. Found by reading the code, not reproduced.
- **Fix:** give an error when `.git` exists but is incomplete. A folder without any `.git` still has no symlinks.
- **Decided:** left for now (2026-12-30).
- **Spec first:** AC-84 of `specs/2026-12-29-project-context.md` says nothing about damaged clones.

### 32. A review while an index build ends can miss the repo map (S)

- **Problem:** after a code change, `repo-intel/pipeline/incremental.ts` and `full.ts` delete the old commit's map before the index moves to the new commit. Readers look for the old one until then, so a review that starts just before the build ends can miss the repo map. Found by reading the code, not reproduced.
- **Fix:** delete old maps only after the state is saved.
- **Decided:** left for now (2026-12-30).

### 33. No note when GitHub can't be reached (S-M)

- **Problem:** if the refresh from GitHub fails, for example because the token has expired, the PR page (`GET /pulls/:id` in `modules/pulls/routes.ts`), the intent and the PR brief use the saved PR and only the log says so. A paid brief or intent can then be based on an old commit, and it isn't marked as outdated, because it is compared with the same saved PR. Found by reading the code, not reproduced.
- **Fix:** tell the page that the refresh failed, and show it once for the whole PR page.
- **Decided:** left for now (2026-12-31).
- **Spec first:** AC-9 and AC-23 of `specs/2026-12-30-pr-brief.md`, and `specs/intent-layer.md`.

### 34. A new base branch doesn't make the intent or the brief outdated (S)

- **Problem:** `calculatePrVersionHash` in `platform/pr-version-hash.ts` uses only the title, the description and the newest commit. When a PR gets another base branch, its files can change while the hash stays the same, so the saved intent and brief count as current. Found by reading the code, not reproduced.
- **Fix:** add the base branch to the hash, and to `buildPrVersion` in `client/src/domains/brief/utils.ts`.
- **Also:** all saved intents and briefs then show as outdated once.
- **Decided:** left for now (2026-12-31).
- **Spec first:** "PR version" in `specs/2026-12-30-pr-brief.md`, and `specs/intent-layer.md`.

## Phase 2: structure, cheapest first

These don't change behavior, except where marked. From 59 known violations down to about 24, all in `repo-intel`.

### 9. Cleanup (S, 4 violations)

- Remove the barrels nobody imports: `adapters/index.ts` and `modules/repo-intel/index.ts`.
- Remove `RunBus.isComplete` and `GITHUB_TOKEN_SECRET`, which have no callers, and the unused `@fastify/autoload` package.
- Replace the NUL byte in `repo-intel/pipeline/repo-map.ts` and `platform/model-router.ts` with the `\0` escape. It makes search tools skip these files.
- Move `SUPPORTED_EXT` and `MAX_SIGNATURE_CHARS` from `repo-intel/constants.ts` to `platform/`.
- Keep `model-router.ts`, `trace-builder.ts`, `prompts.ts` and the empty milestone parts. They look like scaffolding: ask before removing any.

### 10. `workspace` (S, 2 violations)

- The reference module. Its code is in the skill's `examples.md`.
- There is no test for `GET /workspace`: add one first. Then give the ❌ snippet in `examples.md` a new source.

### 11. `agents`, then `repos` (S each, 2 PRs, 8 violations)

- `agents` needs only its repository and `llm`. `agents-versions.it.test.ts` builds the service from a fake container, so it changes too.
- `repos` needs its repository, `jobs` and `git`. Move the job names to `modules/_shared/constants.ts` and parse the job payload.
- **Separate PR, changes behavior:** save an agent and its version in one transaction. Make `setSkills` one too.

### 12. `pulls` and `polling` (L, 2-3 PRs, 5 violations)

- Both contain the same PR sync, and the copies have drifted: only one sets `openedAt`, and neither updates `base`. Use one service and one repository: `pulls/repository.ts` exists, but only saves the refresh of one PR.
- Order: reads first, then the sync, then comments.
- Tests to keep green: the PR list tests in `reviews.it.test.ts`, the comment tests, and the poll test in `integration.it.test.ts`.
- **Separate PR, changes behavior:** upsert all PRs in one statement, and update `base`, `branch` and `openedAt`.
- This closes the biggest blind spot of `check:layers`: 13 lines in `pulls/routes.ts` use `container.db`.

### 13. `settings` (S-M, 3 violations)

- A repository and a service. `settings/repository.ts` exists, but only covers feature models; the settings queries are still in `routes.ts`.
- Keep the rule that a key is tested before it is saved.

### 14. `reviews` (L, 3 PRs, 13 violations, after items 1, 2 and 4)

1. Split `run-executor.ts` (437 lines): run loop, prompt context, trace. Move the formatting rules to `helpers.ts` with tests, and keep the prompt text identical.
2. Replace `Container` with ports, starting with `findings.ts` and `diff-loader.ts`.
3. **Changes behavior:** move the live log to the service, as in the skill's `examples.md`. Check the workspace for events and cancel. End the stream for unknown and finished runs, and free the event buffers.

## Phase 3: reliability and speed

### 15. LLM adapters (M)

- Timeouts only stop waiting, not the request. The SDK's retries multiply with ours, up to 12 calls for one attempt. Use the SDK's `timeout` and `maxRetries`, as `OpenRouterProvider` does.
- Share the "ask, parse, ask again" loop that the three providers repeat. Write tests for all three first.
- Report a reply cut off at the token limit, instead of asking again.
- Check a likely bug: Anthropic's second attempt sends plain text after a `tool_use` block, where the API expects a `tool_result`.
- Turn the SDKs' errors into our own, for example "not reached" and "answered with status N", after the retries. Today `isProviderUnreached` in `brief/helpers.ts` recognizes them by class name, so a renamed class brings back the wrong reason (AC-63 in `specs/2026-12-30-pr-brief.md`). `reviewer-core` can't import our errors, so wrap OpenRouter in `container.ts`. This changes the errors of all features, so test them too.

### 16. GitHub adapter (S-M)

- Posting a comment is retried, so it can be posted twice. No retries on writes.
- Turn GitHub errors into `ExternalServiceError`, after the retries. Today an expired token gives a 500 or a 400.

### 17. Jobs after a restart (S)

- At startup, mark `queued` and `running` jobs as `failed` with a reason, as we do for reviews.

### 18. Indexes (S, one generated migration)

- Add `findings(review_id)`, `reviews(pr_id, created_at)`, `agent_runs(pr_id, ran_at)`, `pr_files(pr_id)` and `pr_commits(pr_id)`.
- The gain is small at today's size.

### 19. Safe re-indexing (L)

- The old index is deleted before the new one is ready, so a crash leaves an empty map.
- Two runs for the same repo at once can also save a wrong `full`: the one that saves last wins, even if the other replaced its data.
- When a repo has no JS or TS files any more, `clearIndex` in `pipeline/full.ts` deletes the old index in five steps. Do it in one repository method with one transaction, which needs no new design.
- Parse and build the graph first, then replace everything in one transaction, with a lock per repo.
- The time limits barely work either: the total budget is checked only while files are being queued, and the per-file limit can't interrupt parsing.
- While a build replaces the index, readers get the state from before it, but the rows are already new. A Blast Radius map that loads then can show the new line numbers with the old commit, so its links open the wrong lines.
- A slow, older re-sync that ends after a newer one resets the clone to its older commit and indexes that (AC-18 in `specs/blast-radius.md`). Possible fix: number the re-syncs of a clone, and skip the reset when a later one has finished.
- A re-sync without code changes that overlaps a build can write its commit onto an index that the build has just marked as `failed` with no commit, or move a newer index back to its older commit: `advanceSha` in `repo-intel/repository.ts` doesn't check that the saved commit is still the one its diff started from. Possible fix: pass that commit, and change nothing if the row holds another one.

### 27. The right count after a build that reached its time budget (S)

- **Problem:** when a full build reaches its time budget, `repo-intel/pipeline/full.ts` replaces only symbols and references. The file ranks, edges and facts of the older index stay, and `listNotIndexedFiles` in `repo-intel/service.ts` goes by the ranks. So the Blast Radius card can count the wrong number of files that aren't in the index. On a first index without ranks, every changed code file counts as missing.
- **Fix:** clear the old rows, and save ranks for the files that were parsed.

## Not planned

- Converting `repo-intel` to ports: the most work for the least gain, while other modules use it through its facade.
- Response schemas on every route: add them when a module is converted.
- Auth or JWT, BIGINT ids, Postgres enum types, soft deletes and pagination of the PR list. The general skills suggest them, but they don't fit this project.

## Small finds

Do these when you touch the file:

- `sliceDiff` in `reviewer-core` matches `src/a.tsx` when it looks for `src/a.ts`. It only affects map-reduce reviews.
- `reviewsForPull` in `reviews/service.ts` loads each agent separately just for its name.
- `reviewsForPull` in `reviews/repository/review.repo.ts` loads findings without a fixed order. After Accept or Dismiss, cards of the same severity can swap places, and a second click can hit the wrong one. Sort by `findings.id`, as `getRunReview` in the same file does.
- `parseUnifiedDiff` in `adapters/git/diff-parser.ts` counts `\ No newline at end of file` as a line. Later line numbers in that hunk are one too high, so a finding can point to a line that doesn't exist. Skip that marker, as `parsePatch` in the client does.
- For an older merged PR, the Blast Radius card can say "No prior PRs found" although there are some: `adapters/github/octokit.ts` reads only each file's newest 10 commits, and `buildPriorPulls` in `blast/helpers.ts` drops the PRs merged after this one. Read the history up to the PR's merge, or say that older PRs weren't checked. The limit is described in `specs/blast-radius.md`.
- `reviews/findings.ts` answers 500 instead of 404 if the finding was deleted in the meantime.
- `repo-intel/pipeline/resolve.ts` reads a Postgres error code to recognize a timeout. Catch the error in `resolveReferences` in the repository instead, and throw an `ExternalServiceError` with our own text.
- `DepCruiseGraph.buildEdges` finds no imports, and reports no error, when the clone's path goes through a symlink. The index is then `full` without callers. Resolve the root with `realpath` first.
- `walkClone` in `repo-intel/pipeline/walk.ts` notices only a clone folder that can't be listed. A subfolder that can't be listed is skipped without a trace (`walkDir`): its files are missing, but the index is saved as `full`. Count such folders, log them, and save `partial`.
- `filesIndexed` and `filesSkipped` grow with every incremental build, because `repo-intel/pipeline/incremental.ts` adds the reparsed files to the old totals. No page shows them. Count them from the `walk` result.
- `extractEndpoints` and `extractCrons` in `adapters/codeindex/extract.ts` skip only lines that start as a comment. A route or cron job in a comment after code, or in a `/* */` block without leading stars, still counts.
- `listNotIndexedFiles` in `repo-intel/service.ts` also lists changed files in `EXCLUDED_DIRS`, such as `vendor/`, and files over `MAX_FILE_SIZE`. They are never indexed, so the Blast Radius card offers a rebuild that can't help.
- `AgentsService.listModels` returns an empty list for any error and logs nothing.
- `db/seed.ts` creates agents without a first version, so their original prompt is missing from the history.
- `readDocument` in `adapters/local-documents/index.ts` drops the error when git can't check for symlinks. A review then skips every attached document as "missing", and nothing logs why. Keep skipping them, but log the cause, for example through a callback set in `container.ts`.
- `loadRunDocuments` in `project-context/run-documents.ts` reads the attached documents one by one, and each read starts git twice for the same symlink check. Check once per review. This needs a new method in the port `LocalDocumentReader`, in both copies of `@devdigest/shared`.
- `POST /repos/:id/attachments/changes` answers 500 instead of 422 for a path with a NUL character that is only detached, because Postgres refuses the character. The app never sends such a path. Refuse it in `contracts/project-context.ts`, in both copies.
- `replaceAgentSkills` in `agents/repository.ts` deletes and inserts an agent's skills without a lock. If two saves overlap, the second one can fail with a duplicate key and answer 500. Lock the agent's row first, as `lockAgents` in `project-context/repository.ts` does.
- `getState` in `intent/service.ts` reads the saved intent first and "is generating" after it. If an intent is saved in between, the answer has the old intent or none and says that nothing is running, so the page stops asking and shows the new one only after a reload. Read "is generating" first.
- `regenerate` in `intent/service.ts` passes on a database error of `saveIntent`, and `app.ts` logs it whole. A failed query has its parameters in the message, so the intent's text can reach the log. Throw an error of our own without them.
- `buildPrKey` in `intent/service.ts` uses the PR's ID as the request sent it, but a generation is stored under the ID from the database. With an upper-case ID, `getState` says that nothing is running while an intent is being generated. The app never sends such an ID. Use lower case, as `brief/service.ts` does.
- `saveUnlessNewer` in `brief/service.ts` and `intent/service.ts` sets the generation's number before the save and keeps it when the save fails. An older generation that ends later is then dropped, and the log wrongly says that a newer one is already saved. Set the number back when the save fails. For the brief, this also changes a known limit in `specs/2026-12-30-pr-brief.md`.
- `runGeneration` in `brief/service.ts` logs "call failed" without tokens and cost when the model answered but the brief can't be saved, or a text of the answer is blank. The call was paid, and neither the card nor the log shows its cost. Add the tokens and the cost to that line, and say "not saved" for a failed save. Left for now, decided on 2026-12-31.
- `cleanText` in `_shared/helpers.ts` keeps invisible characters that change the text direction, such as U+202E, in the model's texts. A title or reason of the PR brief, or a text of the intent, can then show its letters in another order. Remove the direction controls there too. Left for now, decided on 2026-12-31.
