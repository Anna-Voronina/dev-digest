# Development Plan: Re-sync fix

> Written before the change and not updated after it. For how things work now, read the code, `docs/` and `specs/`.

- **Goal:** "Rebuild index" says why it failed, and works for any default branch. Any client can read the result of its own re-sync.
- **Spec:** `specs/blast-radius.md`, AC-1 to AC-28
- **Mode:** single-agent - chosen by the user (D22)
- **Packages:** `server/`, `client/`. `reviewer-core/` only for its checks, because the server copy of `@devdigest/shared` changes. `mcp-server/` needs no change: it reads `GET /pulls/:id/blast` and already knows `index_failed`.
- **Assumptions:**
  - The API is one process, as `server/src/app.ts:94` already says. So the latest re-sync and the running index builds are kept in memory, without a migration.
  - The answer of `POST /repos/:id/resync` keeps its fields. The ID of the re-sync is `jobId`, the ID of its row in `jobs`.
  - No rate limit of its own for `POST /repos/:id/resync`: a second request joins the running re-sync, and the global limit still applies.
  - Until a new re-sync has its ID, `resync` in the index state is `null`. No page knows the ID before that either.
- **Out of scope:**
  - `POST /repos/:id/refresh` doesn't move the index forward (D4, stays in backlog item 8)
  - jobs after a restart (backlog item 17)
  - safe re-indexing with one transaction and a lock per repository (backlog item 19). Two index builds of one repository at once can still disturb each other
  - everything of Project Context

## Requirements

- **AC-1** → T5
- **AC-2** → T3, T5 - holds today, and must still hold after the rewrite
- **AC-3** → T5 - holds today, and must still hold after the rewrite
- **AC-4** → T5 - holds today, and must still hold after the rewrite
- **AC-5** → T3, T5
- **AC-6** → already met - `client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/_components/IndexAlerts/IndexAlerts.tsx:62` - the red box with `role="alert"` and its place. `client/src/lib/hooks/repo-intel.ts:120` - no toast
- **AC-7** → already met - `client/src/lib/hooks/repo-intel.ts:146` - the error is read from the mutation cache, which keeps it for 5 minutes after the page is left
- **AC-8** → T1, T3
- **AC-9** → already met - `server/src/modules/repo-intel/service.ts:142` - no code puts the old commit back after a failed build
- **AC-10** → T2
- **AC-11** → T2, T3
- **AC-12** → T2
- **AC-13** → T1, T3
- **AC-14** → T3
- **AC-15** → T1, T3
- **AC-16** → T1, T4
- **AC-17** → T3
- **AC-18** → T3
- **AC-19** → T3
- **AC-20** → T3 - holds today, and must still hold after the rewrite
- **AC-21** → T1, T3
- **AC-22** → T3
- **AC-23** → T5
- **AC-24** → T3
- **AC-25** → T3
- **AC-26** → T4
- **AC-27** → T1, T3
- **AC-28** → T1

## Current state

**Git adapter**

- `server/src/adapters/git/simple-git.ts:213` - `sync` fetches `origin <branch>` and resets to `origin/<branch>`. The first clone has depth 1 (`server/src/modules/repos/constants.ts:9`), so git tracks only one branch, and `origin/<new name>` never appears after a rename: change
- `server/src/adapters/git/simple-git.ts:133`, `:142`, `:164` - `git`, `netGit` and `scrubRemote` run in the clone folder without checking that it is a repository. Without a `.git` there, git uses the closest parent repository: change
- `server/src/adapters/git/simple-git.ts:181` - `clone` already clones again when the folder or its `.git` is missing: keep, so the refresh button really helps after AC-27
- `server/src/adapters/mocks.ts:323` - `MockGitClient`: extend

**Index builds**

- `server/src/modules/repo-intel/pipeline/full.ts:217` and `:110` - delete the old rows, and save the state only at the end (`:292`). After an error or a restart in between, the old state stays, usually `full`: change
- `server/src/modules/repo-intel/pipeline/full.ts:113` - for a repository without code files, a failed save of the state is swallowed after the old rows were deleted: change
- `server/src/modules/repo-intel/pipeline/full.ts:105` - a clone folder that can't be listed is saved as `partial`: change
- `server/src/modules/repo-intel/pipeline/incremental.ts:224` - deletes the rows of the changed files: change. `:113` - with an empty saved commit, `git diff ..<head>` compares HEAD with itself, finds nothing, and `advanceSha` then saves a commit for a damaged index: change
- `server/src/modules/repo-intel/repository.ts:210` - `tryGetIndexState` already maps `failed` to the reason `index_failed`: reuse
- `server/src/modules/repo-intel/service.ts:195`, `:229`, `:373` - the three reads of the index state for the outside: change

**Re-sync**

- `server/src/modules/repo-intel/service.ts:142` - `resyncRepo` returns failures, and `:185` drops them: change. `:163` - an index that isn't `full` is rebuilt in full: keep
- `server/src/modules/repo-intel/routes.ts:32`, `:43` - both endpoints: change
- `server/src/platform/jobs.ts:84` - after 120 seconds the job is marked `failed`, but the work goes on. `server/src/platform/resilience.ts:35` - retries only errors with some `status` or `code` values: both stay as they are
- `server/src/modules/repos/service.ts:47` - the clone job. The branch column has the default `main` (`server/src/db/schema/repos.ts:15`), and no code writes it: change

**Client**

- `client/src/lib/hooks/repo-intel.ts:65` - `rebuildIndex` waits for a later `updatedAt`: change
- `client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/useRebuildIndex.ts:7` - the card's callbacks: change
- `client/src/domains/blast/constants.ts:11` - `BLAST_REASON_KEYS`, the pattern for message keys per contract value: follow

## Design decisions

- **The latest re-sync is kept in memory, one record per repository** - the `jobs` table can't give the state: it says `failed` after 2 minutes, and `running` forever after a restart. A record that is created before the first `await` can't lose a race between two requests. After a restart there is none, so nobody joins a dead re-sync, and AC-21 allows an empty answer. *Based on:* AC-17, AC-21, AC-22, `server/INSIGHTS.md` 2026-12-20 "A repo was added (`201`) but never clones"
- **The index is marked `failed` in the database before the first old row is deleted** - then a crash, a restart or a database error at any later moment leaves the right state behind. If the mark itself can't be saved, nothing was deleted yet, and the old map stays. *Based on:* AC-10, AC-11, AC-12, D20
- **While a build runs, readers get the state from before it, out of memory** - see "Why no map says 'failed' during a normal rebuild" below. *Based on:* the known limit in the spec
- **Builds decide only from the database, never from that memory** - so a build never patches an index that another build has already damaged. If in doubt, it builds in full. *Based on:* AC-12
- **The default branch comes from `git ls-remote --symref origin HEAD`** - it needs no token for a public repository, and uses the same login as the clone. *Based on:* AC-13, the git documentation
- **`sync` names both sides of the fetch in full** - `+refs/heads/<branch>:refs/remotes/origin/<branch>`. git's documentation says that a clone with one branch updates only that branch otherwise. *Based on:* AC-13
- **Two new methods on the port instead of error classes** - `hasClone` and `getDefaultBranch`. The service can't import an error class from an adapter without a new layer violation. *Based on:* `onion-architecture`
- **The re-sync throws one error of its own, without `code` or `status`** - the job runner never retries it, so one request has one result. The original error is logged where it is caught. *Based on:* AC-24, `server/src/platform/resilience.ts:35`

### Why no map says "failed" during a normal rebuild

`runningIndexBuilds` (new, see "Contracts") is one object for the whole process. Both instances of `RepoIntelService` use it: the one in `routes.ts`, which builds, and `container.repoIntel`, which answers the map.

| Moment | In the database | In memory | What a map shows |
|---|---|---|---|
| Before the build | old state | nothing | the old state |
| The build is about to delete | old state | old state, set first | the old state |
| The mark is saved, rows are deleted and written | `failed`, no commit | old state | the old state, and maybe an emptier map, as the known limit says |
| The build saved its result | new state | gone when the build ends | the new state |
| The build failed | `failed`, no commit | gone when the build ends | `index_failed` |
| The API restarted in between | `failed`, no commit | gone | `index_failed` |

- **Order when marking:** memory first, then the database. Order when reading: memory, then the database, then memory again. A read that sees `failed` from a running build therefore always finds the old state in the second look. A build can't end during that one read, because it needs several queries after the mark.
- **First index of a repository:** the old state is "none", so the map says that the repository isn't indexed yet, as today.
- **The old state was already `failed`:** the map keeps saying so until the rebuild succeeds. That is true, and not a normal rebuild of a good index.
- **One place covers all readers:** the card and the MCP tool both read `GET /pulls/:id/blast`, which calls `container.repoIntel.getBlastRadius`.
- **A page that waits for its re-sync** gets the result only after the build has ended and the memory is gone, so its reload shows the truth.

### What changes for the other index builds

The first build after cloning (`repo-intel-index`) and the one that `POST /repos/:id/refresh` starts (`repo-intel-refresh`, and again `repo-intel-index` after its clone job) share the pipeline:

- **If they fail after they began to delete, or a restart interrupts them,** the map now says "Indexing the repository failed." Today it can look complete.
- **A refresh after such a failure** builds in full. Today it can save a commit for the damaged index.
- **A clone folder that can't be listed** no longer replaces the saved state with `partial`. The old state stays.
- **A repository without code files:** a failed save of the state fails the job. Today it is swallowed.
- **Unchanged:** when they run, what they download, their time limit, and that no endpoint reports their result. They are no re-sync, so they never show in `resync`.

## Contracts

**In both copies of `@devdigest/shared`, `contracts/platform.ts`, after `Repo`:**

```ts
/** Why a re-sync failed. */
export const ResyncFailureReason = z.enum(['download_failed', 'not_cloned', 'index_build_failed']);
export type ResyncFailureReason = z.infer<typeof ResyncFailureReason>;

/** The re-sync of a repository that was started last. `reason` is null unless it failed. */
export const RepoResync = z.object({
  id: z.string(),
  state: z.enum(['running', 'done', 'failed']),
  reason: ResyncFailureReason.nullable(),
});
export type RepoResync = z.infer<typeof RepoResync>;
```

**In both copies of `@devdigest/shared`, `adapters.ts`, `GitClient`:**

```ts
/** True when the clone's folder is a git repository of its own, not only a folder inside another one. */
hasClone(repo: RepoRef): Promise<boolean>;
/** The default branch that GitHub names now. Throws when it can't be reached or names none. */
getDefaultBranch(repo: RepoRef): Promise<string>;
```

The client copy already lacks `sync` and `diffNameOnly`. Add only the two new methods there.

**Endpoints** (both: 422 for an id that isn't a UUID, 404 for an unknown repository or one of another workspace):

- `POST /repos/:id/resync` → 202 `{ status: 'accepted', jobId: string }`, or 202 `{ status: 'accepted', degraded: true, reason: 'no_handler' }` when it couldn't be started. Both as today
- `GET /repos/:id/index-state` → 200 `IndexState & { resync: RepoResync | null }`

**In `server/src/modules/repo-intel/index-builds.ts`** (new):

```ts
export class RunningIndexBuilds {
  /** Counts the build while it runs. After the last one of a repository ends, also with an error, its kept state is dropped. */
  run<T>(repoId: string, build: () => Promise<T>): Promise<T>;
  /** Keeps what readers get while the build replaces the index. Only the first one counts, until the last build ends. */
  keepState(repoId: string, state: IndexState | null): void;
  /** After a build saved its result: readers get it although another build still runs. Does nothing without a kept state. */
  replaceState(repoId: string, state: IndexState): void;
  /** The kept state, `null` for "no index before", or `undefined` when nothing is kept. */
  findState(repoId: string): IndexState | null | undefined;
}
export const runningIndexBuilds: RunningIndexBuilds;
```

**In `server/src/modules/repo-intel/resyncs.ts`** (new):

```ts
export class ResyncFailedError extends Error {
  constructor(readonly reason: ResyncFailureReason);
}

export class ResyncTracker {
  /** Joins the running re-sync, or starts one with `enqueue`. Rejects for every caller when `enqueue` does. */
  start(
    repoId: string,
    enqueue: () => Promise<{ id: string; done: Promise<void> }>,
    now?: Date,
  ): Promise<string>;
  /** Runs the work of one re-sync and records how it really ended, also after the job's time limit. */
  run(repoId: string, jobId: string, work: () => Promise<unknown>): Promise<void>;
  getLatest(repoId: string): RepoResync | null;
}
```

**In `client/src/lib/hooks/repo-intel.ts`:**

```ts
/** The re-sync ran and failed. */
export class RebuildFailedError extends Error {
  constructor(readonly reason: ResyncFailureReason);
}
```

- `IResyncRepoIntelOptions` gets `onFailed?: (error: Error) => void | Promise<void>`. It runs for every error except `RebuildTimeoutError`, as T6, step 7 of `docs/plans/2026-12-29-project-context.md` expects.
- `RepoIntelState` gets `resync: RepoResync | null`.

**How a client sees that a re-sync failed:** it sends `POST /repos/:id/resync` and keeps `jobId`. Then it reads `GET /repos/:id/index-state` until `resync.id` is that ID and `resync.state` isn't `running`. In the web client, `useResyncRepoIntel` does this.

- **Breaks:** no existing field or type. The behavior changes on purpose, so these existing tests fail until the test writer updates them:
  - `server/test/repo-intel-resync.test.ts` - all cases - `resyncRepo` throws on a failure, asks for the branch and saves it - T3
  - `server/test/indexer-pipeline.test.ts` - only "is `partial` and deletes nothing when the clone folder is missing" - T2
  - `client/src/lib/hooks/repo-intel.test.tsx` - all four cases - the wait goes by the ID - T5
  - `BlastRadiusCard.test.tsx` - the cases that call `startRebuild`, except "says below the numbers that the rebuild couldn't be started, and reloads nothing" - their `POST` answer has no `jobId` - T5

## Tasks

### T1. The git adapter names the default branch, follows a rename and never leaves the clone

- **Covers:** AC-8, AC-13, AC-15, AC-16, AC-21, AC-27, AC-28
- **Side:** contract
- **Depends on:** none
- **Risk:** high - `sync` runs `reset --hard`, and the clones lie inside the DevDigest repository
- **Files it owns:**
  - `server/src/vendor/shared/contracts/platform.ts` - changed - `ResyncFailureReason`, `RepoResync`
  - `client/src/vendor/shared/contracts/platform.ts` - changed - the same edit
  - `server/src/vendor/shared/adapters.ts` - changed - two methods on `GitClient`
  - `client/src/vendor/shared/adapters.ts` - changed - the same edit
  - `server/src/adapters/git/simple-git.ts` - changed - the guard, the default branch, `sync`
  - `server/src/adapters/mocks.ts` - changed - `MockGitClient`
- **Skills:** `onion-architecture`, `zod` (`references/schema-use-enums.md`, `references/object-optional-vs-nullable.md`), `security`
- **Insights:** none for this code
- **Steps:**
  1. **Contracts:** add the types and methods from "Contracts" to both copies, as the same edit. Never copy one file over the other.
  2. **The guard:** `hasClone(repo)` runs `git rev-parse --show-cdup` in the clone's folder. It is `true` only when the command works and prints an empty text. In a folder inside another repository it prints `../../` or similar, and without any repository or folder it fails. Don't compare paths: on macOS their case and links can differ.
  3. **Use it everywhere:** no git command may start in a clone folder before the guard. Make `git(repo)` asynchronous, so that it throws a clear error without a clone. Give the network commands and `scrubRemote` the same way in, for example one private method that returns the checked folder.
     - This covers `fetchPullHead`, `sync`, `getDefaultBranch`, `currentHead`, `diff`, `diffNameOnly`, `blame`, `log`, and the "already cloned" part of `clone`.
     - The guard's own command only reads.
     - The first clone runs in the clone root and creates a new folder, so it needs no guard. `readFile` and `clonePathFor` don't run git.
     - `diffNameOnly` still returns `[]` for two equal commits without running git.
  4. **`clone` keeps its choice:** with a `.git` it fetches, without one it deletes the folder and clones again. Don't delete a folder because the guard failed: a git that can't start would then cost the user the clone.
  5. **`getDefaultBranch(repo)`:** clean the remote with `scrubRemote`, then run `git ls-remote --symref origin HEAD` through the network client.
     - Take the branch only from a line that is exactly `ref: refs/heads/<branch>`, a tab and `HEAD`. A repository can also have a branch called `HEAD`, so other lines don't count.
     - Without such a line, or if the name starts with `-`, throw an error that says no default branch was found. Never fall back to another name.
  6. **`sync(repo, branch)`,** in this order:
     1. guard, `scrubRemote`, and remember the current commit, if there is one
     2. fetch `+refs/heads/<branch>:refs/remotes/origin/<branch>` with `RESYNC_FETCH_DEPTH`
     3. `git remote set-branches origin <branch>`, so that the plain fetch of the refresh button doesn't ask for a renamed branch any more
     4. `reset --hard refs/remotes/origin/<branch>`
     5. if the reset fails, try `reset --hard <remembered commit>`, ignore an error of that, and throw the first error
  7. Correct the comment of `sync` in the adapter and in the server's contract: it says "`fetch origin`" and "`origin/<branch>`".
  8. **`MockGitClient`:** `MockGitOptions` gets `defaultBranch?: string` (default `main`) and `isCloned?: boolean` (default `true`). The two new methods answer from them.
- **Existing tests to run:** `pnpm exec vitest run test/git-adapter-safety.test.ts test/adapters.test.ts test/test-app.test.ts test/contracts.test.ts` in `server/` - passes
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass in `server/`, `npm run typecheck` and `npm test` pass in `reviewer-core/`, `pnpm typecheck` passes in `client/`
  - in `simple-git.ts`, every call of `gitAt` with a clone folder outside `hasClone` comes after the guard
  - `sync` changes the working tree only after the fetch, and no line of it uses the short name `origin/<branch>`
  - `git diff` shows the same added lines in both copies of `contracts/platform.ts`, and the same two methods in both `adapters.ts`

### T2. A failed or interrupted index build is saved as `failed`

- **Covers:** AC-10, AC-11, AC-12
- **Side:** backend
- **Depends on:** T1
- **Risk:** high - every index build goes through this code, and the map must not say "failed" during a normal rebuild
- **Files it owns:**
  - `server/src/modules/repo-intel/index-builds.ts` - new, application - `RunningIndexBuilds` and its one instance
  - `server/src/modules/repo-intel/pipeline/replace.ts` - new, application - marks the index before the first delete, and saves the result
  - `server/src/modules/repo-intel/pipeline/full.ts` - changed
  - `server/src/modules/repo-intel/pipeline/incremental.ts` - changed
  - `server/src/modules/repo-intel/helpers.ts` - changed - `buildIndexState`, taken from `tryGetIndexState`
  - `server/src/modules/repo-intel/types.ts` - changed - the type of the saved values that `buildIndexState` takes
  - `server/src/modules/repo-intel/repository.ts` - changed - `tryGetIndexState` uses `buildIndexState`
  - `server/src/modules/repo-intel/service.ts` - changed - the three reads of the index state
- **Skills:** `onion-architecture`, `drizzle-orm-patterns`, `security`
- **Insights:**
  - `server/INSIGHTS.md` 2026-12-25, "Two modules must share in-memory state" - it puts the shared object in `container.ts`. Here a single instance in the module is enough, because only `repo-intel` uses it, as `runBus` does in `platform/sse.ts`. Never create a second instance.
  - `server/INSIGHTS.md` 2026-12-28, "Changing what the indexer extracts" - this task doesn't change what is extracted, so don't raise `INDEXER_VERSION`.
- **Steps:**
  1. **`index-builds.ts`:** build the class from "Contracts". `run` increases the count before it calls the build, without an `await` before that, and decreases it in `finally`.
  2. **`buildIndexState`** in `helpers.ts`: a pure function from the saved values, `stats` and `updatedAt` to `IndexState`. Move the mapping out of `tryGetIndexState` without changing it.
  3. **`pipeline/replace.ts`,** two functions that take the repository:
     - *Before the first delete:* read the saved state with `shouldThrow: true`, call `keepState`, then save the mark with `upsertIndexState`: status `failed`, an empty commit, `INDEXER_VERSION`, 0 files and empty `stats`. An error goes to the caller, and then nothing was deleted.
     - *The result:* `upsertIndexState` with the final values, then `replaceState` with `buildIndexState` of the same values.
     - Take narrow types, as `ReferenceResolver` in `pipeline/resolve.ts` does. Then the layer check finds no new import of the repository.
  4. **`runFullIndex`:** wrap the whole function in `runningIndexBuilds.run`. Call the mark right before `deleteAllForRepo` (`:217`), and right before `clearIndex` (`:110`). Save both results with the new function, so a failed save after `clearIndex` throws. `safePersist` stays only for "no clone".
  5. **A clone folder that can't be listed** (`isRootUnreadable`): save nothing and delete nothing. Return status `failed` with the reason `clone_unreadable`.
  6. **`runIncremental`:** wrap it in the same way. A nested full build only counts as a second one.
     - Build in full when there is no saved state, another indexer version, the status `failed`, or an empty saved commit.
     - Call the mark right before `deleteForFiles` (`:224`), and save the result with the new function.
     - The two branches that delete nothing (`touchIndexState` and `advanceSha`) stay as they are.
  7. **`service.ts`:** one private method reads the state for the outside: memory, then the database, then memory again. A kept `null` means "no row". `getIndexState`, `getBlastRadius` (with `shouldThrow`) and `getRepoMap` use it. `resyncRepo` keeps reading the repository directly.
  8. Correct the comments that are wrong now: the header of `full.ts` and the comment of `runFullIndex`, which says that a crash saves `failed`.
- **Existing tests to run:** `pnpm exec vitest run test/indexer-pipeline.test.ts test/repo-intel-blast.test.ts test/repo-intel-facade-degraded.test.ts test/repo-intel-resync.test.ts` in `server/` - passes, except on purpose:
  - `indexer-pipeline.test.ts` "is `partial` and deletes nothing when the clone folder is missing"
  - `repo-intel-resync.test.ts` "rebuilds a `%s` index in full, also without new commits", because the mark is a second saved state
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass in `server/`, and `known-layer-violations.json` is unchanged
  - in `full.ts` and `incremental.ts`, no call that deletes or replaces rows comes before the mark
  - `grep -rn "tryGetIndexState" server/src` shows only the repository, the pipeline, `resyncRepo` and the new private method

### T3. A re-sync has an ID, a state and a reason, and uses the branch that GitHub names

- **Covers:** AC-2, AC-5, AC-8, AC-11, AC-13, AC-14, AC-15, AC-17, AC-18, AC-19, AC-20, AC-21, AC-22, AC-24, AC-25, AC-27
- **Side:** backend
- **Depends on:** T1, T2
- **Risk:** high - two requests at once, work that goes on after the job's time limit, and errors that must not reach the client
- **Files it owns:**
  - `server/src/modules/repo-intel/resyncs.ts` - new, application - `ResyncTracker`, `ResyncFailedError`
  - `server/src/modules/repo-intel/constants.ts` - changed - `RESYNC_JOIN_MS`, 3 minutes
  - `server/src/modules/repo-intel/types.ts` - changed - the answer of `GET /repos/:id/index-state`
  - `server/src/modules/repo-intel/repository.ts` - changed - two methods
  - `server/src/modules/repo-intel/service.ts` - changed - `resyncRepo`, starting and reading a re-sync, the job handler
  - `server/src/modules/repo-intel/routes.ts` - changed - both handlers
- **Skills:** `onion-architecture` (`examples.md`, "Job payloads and runtime keys"), `fastify-best-practices` (`rules/routes.md`, `rules/error-handling.md`), `drizzle-orm-patterns`, `zod`, `security`
- **Insights:**
  - `server/INSIGHTS.md` 2026-12-20, "A repo was added (`201`) but never clones" - a job's error is only in the log and in `jobs.error`, and `queued` and `running` rows stay after a restart. So never read the state of a re-sync from `jobs`.
  - `server/INSIGHTS.md` 2026-12-25, "Supersedes the 2026-12-21 'Letting an LLM adapter's error reach a route' entry" - catch the original error in the service, log it, and pass on only our own.
- **Steps:**
  1. **`ResyncTracker`:** one record per repository: when it was started, the promise of its ID, its state, its reason, and whether the work began.
     - `start` looks for a running record and creates a new one without an `await` before that. It joins when the record is `running` and at most `RESYNC_JOIN_MS` old, exactly 3 minutes included. A joining caller waits for the same promise.
     - If `enqueue` rejects, remove the record, if it is still the latest one, and reject for all who joined.
     - If `done` rejects although the work never began, the record becomes `failed` with `index_build_failed`: the job runner failed before the handler, for example on a database error. If the work began, ignore `done`, because it also rejects at the 2-minute limit.
     - `run` waits for the record's ID and uses the record only if it is its own. It sets `done` or `failed` when the work has really ended, and throws the error again. An unknown error counts as `index_build_failed`. The result of a replaced re-sync is dropped.
     - `getLatest` returns `null` without a record or while the ID isn't known, and a `reason` only for `failed`.
  2. **Repository:** `checkIsInWorkspace(workspaceId, repoId): Promise<boolean>` and `saveDefaultBranch(repoId, branch): Promise<void>`.
  3. **`resyncRepo(repoId)`,** in this order. It returns the `IndexResult` of a build that is `full` or `partial`, and throws `ResyncFailedError` for everything else:

     | Step | If it fails |
     |---|---|
     | Load the repository | `index_build_failed` |
     | It has no `clonePath`: call `runFullIndex` as today, which saves the "no clone" state | its reason `no_clone` → `not_cloned` |
     | `git.hasClone` is `false` | `not_cloned`, and nothing is saved |
     | `git.getDefaultBranch`, then `git.sync` with that branch, never with the saved one | `download_failed`, and nothing is saved |
     | `saveDefaultBranch` | `index_build_failed` |
     | Read the saved state from the repository. Not `full` → `runFullIndex`, otherwise `runIncremental` | thrown, or a result other than `full` and `partial` → `index_build_failed` |

     - Log the original error once, where it is caught, with `repoId` and the reason. `ResyncFailedError` carries no `cause`, `code` or `status`, so the job runner doesn't retry it and `jobs.error` gets only our text.
  4. **Service methods for the routes:**
     - `startResync(workspaceId, repoId): Promise<string | null>` - `NotFoundError` for a repository that isn't in the workspace, then `ResyncTracker.start`. If enqueuing fails, log the error and return `null`.
     - `readIndexState(workspaceId, repoId)` - the same check, then `getIndexState` plus `resync`.
  5. **Handler:** the job for `RESYNC_JOB_KIND` calls `ResyncTracker.run` with `ctx.jobId` and `resyncRepo`. The handlers of the two other kinds stay as they are.
  6. **Routes:** each handler gets the context, makes one service call and sets the status. Both use the `service` that the plugin creates, because it owns the tracker. Correct the comments that say the outcome shows only in `repo_index_state`.
  7. Correct the comments of `resyncRepo` and `registerIndexJobHandlers`.
- **Existing tests to run:** `pnpm exec vitest run --exclude '**/*.it.test.ts'` in `server/` - passes, except `repo-intel-resync.test.ts` (all cases) and the one case of `indexer-pipeline.test.ts` from T2, on purpose
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass in `server/`, and `known-layer-violations.json` is unchanged
  - `ResyncTracker.start` has no `await` between reading the latest record and saving the new one
  - `resyncRepo` never reads `defaultBranch` of the saved repository
  - no handler in `routes.ts` uses `container` except in `getContext`
  - `platform/jobs.ts` and `platform/resilience.ts` are unchanged

### T4. A new repository gets its real default branch after the first clone

- **Covers:** AC-16, AC-26
- **Side:** backend
- **Depends on:** T1
- **Risk:** low - one more step in the clone job, which can't fail it
- **Files it owns:**
  - `server/src/modules/repos/service.ts` - changed - `runCloneJob`, and an optional logger as in `RepoIntelService`
  - `server/src/modules/repos/repository.ts` - changed - whether a repository was cloned before, and `updateClonePath` with an optional branch
  - `server/src/modules/repos/routes.ts` - changed - passes `app.log`
- **Skills:** `onion-architecture`, `fastify-best-practices`, `drizzle-orm-patterns`, `security`
- **Insights:** `server/INSIGHTS.md` 2026-12-20, "A repo was added (`201`) but never clones" - an error in the clone job is easy to miss, so log the failed branch lookup.
- **Steps:**
  1. Before cloning, read whether the repository already has a `clonePath`.
  2. After a first clone, ask `git.getDefaultBranch`. If it fails, log the original error with `repoId` and go on without a branch: `main` stays saved.
  3. Save the path and the branch in one update, so that a re-sync, which needs the path, can't come in between.
  4. A later clone job, from the refresh button, doesn't touch the saved branch (D4, AC-25).
- **Existing tests to run:** `pnpm exec vitest run test/repos-url.test.ts test/routes-smoke.test.ts`, and with Docker `pnpm exec vitest run test/integration.it.test.ts`, in `server/` - passes
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass in `server/`, and `known-layer-violations.json` is unchanged
  - `updateClonePath` writes `default_branch` only when it gets a branch
  - an error of `getDefaultBranch` can't leave `runCloneJob`

### T5. The card shows why a rebuild failed

- **Covers:** AC-1, AC-2, AC-3, AC-4, AC-5, AC-23
- **Side:** UI
- **Depends on:** T1, T3
- **Risk:** medium - the hook is also the base of the Project Context build
- **Files it owns:**
  - `client/src/lib/hooks/repo-intel.ts` - changed - the wait by ID, `RebuildFailedError`, `onFailed`
  - `client/src/domains/blast/constants.ts` - changed - `REBUILD_FAILURE_KEYS`
  - `client/messages/en/blast.json` - changed - three texts
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/useRebuildIndex.ts` - changed - reloads after a failed index build
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/_components/IndexAlerts/IndexAlerts.tsx` - changed, client component - the text per error
- **Skills:** `frontend-architecture` (`examples.md`, "Mutations"), `react-best-practices`, `next-best-practices`, `security`
- **Insights:**
  - `client/INSIGHTS.md` 2026-12-22, "Supersedes the 2026-12-20 'every failed mutation already shows a toast' entry" - keep `SHOWS_OWN_ERROR_META`, the `mutationKey` and `useLastResyncError`: they give AC-6 and AC-7.
  - `client/INSIGHTS.md` 2026-12-14, "The Next dev server shows 'Module not found'" - import only types from `@devdigest/shared`. The union for the reasons comes from the type.
- **Steps:**
  1. **`rebuildIndex`:** send the `POST` first. The read before it is no longer needed. Without a `jobId`, throw a plain `Error`: it couldn't be started.
  2. Then read the index state every 2 seconds, up to the same 3 minutes. Look only at an answer whose `resync.id` is the `jobId`: `done` → success, `failed` → `RebuildFailedError` with its reason. Another ID, no re-sync, `running` or a failed read → keep waiting. At the end, `RebuildTimeoutError`, as today.
  3. **`useResyncRepoIntel`:** `onError` reloads the index state for every error, then calls `onTimedOut` for `RebuildTimeoutError` and `onFailed` for every other one.
  4. **`useRebuildIndex`:** `onFailed` reloads the maps only for a `RebuildFailedError` with the reason `index_build_failed`.
  5. **Texts** in `blast.json`, under `rebuild`. `failed` and `timedOut` stay as they are:

     | Key | Text |
     |---|---|
     | `rebuild.reason.download_failed` | The rebuild failed: the code couldn't be downloaded. Check your connection and the GitHub token in Settings. |
     | `rebuild.reason.not_cloned` | The rebuild failed: the repository isn't cloned yet. If you just added it, wait a moment. Otherwise, use the refresh button on the pull request list to clone it. |
     | `rebuild.reason.index_build_failed` | The rebuild failed: the index couldn't be built. |

  6. **`REBUILD_FAILURE_KEYS`:** `Record<ResyncFailureReason, string>`, like `BLAST_REASON_KEYS`. `IndexAlerts` picks the key with a small function outside the component: the timeout, a failed re-sync, or "couldn't be started". Keep the box, its place and `role="alert"`.
  7. Correct the header of `repo-intel.ts`, and the comments that call `updatedAt` the sign that a rebuild ended.
- **Existing tests to run:** `pnpm exec vitest run src/lib/hooks/repo-intel.test.tsx "src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard"` in `client/` - only the cases listed under "Breaks" fail, on purpose
- **Done when:**
  - `pnpm typecheck` passes in `client/`
  - `rebuildIndex` doesn't read `updatedAt`
  - the three new texts are the same as in AC-5, character by character
  - `RebuildFailedError` isn't a subclass of `RebuildTimeoutError`, or the other way round

### T6. The docs describe the new behavior

- **Covers:** none - corrects statements that T1 to T5 make wrong
- **Side:** backend
- **Depends on:** T2, T3, T4, T5
- **Risk:** low - text only
- **Files it owns:**
  - `server/src/modules/repo-intel/README.md` - changed
  - `client/docs/data-flow.md` - changed
  - `server/docs/refactoring-backlog.md` - changed
- **Skills:** none
- **Insights:** none
- **Steps:**
  1. **`repo-intel/README.md`:**
     - "Routes": both answer 404 for a repository of another workspace. `index-state` also returns the latest re-sync. `resync` returns its ID, joins a running one, and asks GitHub for the default branch.
     - A short section on failed builds: the mark before the first delete, the state that readers get while a build runs, and that the latest re-sync is only in memory. Link to `specs/blast-radius.md` for the rules.
     - "What makes an index `partial`": a clone that can't be listed isn't in it any more.
  2. **`data-flow.md`, "Rebuild the index":** the wait goes by the ID of the re-sync. The maps also reload after a failed index build (`onFailed`), and not after a failed download.
  3. **`refactoring-backlog.md`:**
     - Item 8 keeps only the part about `POST /repos/:id/refresh`, with a title, a size and a fix that match it.
     - Item 19, first point: the state no longer says `full` after a crash. The old index is still deleted before the new one is ready, so a crash leaves an empty map.
     - "Small finds": remove the line about the missing workspace check of the two endpoints.
- **Existing tests to run:** None
- **Done when:**
  - `grep -n "updatedAt" client/docs/data-flow.md` finds nothing in the row "Rebuild the index"
  - item 8 names only the refresh, and no line in the backlog says that re-sync works only for `main`
  - no spec, no `INSIGHTS.md` and no file with `project-context` in its name changed

## Order

Only the order of the tasks. The steps, stops and reviews around them are in `.claude/agents/README.md`, "Steps".

1. T1
2. T2
3. T3
4. T4
5. T5
6. T6

- **Migration:** None

## Final checks

**Commands**

- `server/`: `pnpm typecheck && pnpm check:layers && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`
- `client/`: `pnpm typecheck && pnpm test`
- `reviewer-core/`: `npm run typecheck && npm test`

**In the running app,** with the API restarted on the new code:

1. **Rebuild a good repository** from the card on a PR page. Expected: "Rebuilding…", then the newest commit of the default branch, and no red alert. If you open another PR of the same repository while it runs, its map doesn't say "Indexing the repository failed."
2. **Failed download:** switch the network off and press "Rebuild index". Expected: the red alert with the text for "Download failed", below the totals and above the symbols, no toast, and the old map with its old commit. The next rebuild with the network on removes the alert.
3. **Not cloned:** open PR #482 of the demo repository `acme/payments-api`, which has no clone, and press "Rebuild index". Expected: the text for "Not cloned".
4. **Unknown repository:** `curl -i -X POST http://localhost:3001/repos/00000000-0000-4000-8000-000000000000/resync` and `curl -i http://localhost:3001/repos/00000000-0000-4000-8000-000000000000/index-state` - both 404.
5. **Never test a deleted clone by hand** in `server/clones/`. It lies inside this repository, and only the tests, in a temporary folder, may prove the guard.

**The four checks of the Project Context plan** (`docs/plans/2026-12-29-project-context.md`, "Order", step 0):

| Result it needs | Check |
|---|---|
| The real default branch is saved | `grep -rn "defaultBranch" server/src/modules/repos server/src/modules/repo-intel` shows the code that saves it. Then the branch check below |
| The client can read that its re-sync failed | `pnpm exec vitest run src/lib/hooks/repo-intel.test.tsx` in `client/` passes, with a case where the server reports `failed` and the error isn't a `RebuildTimeoutError` |
| A failed download leaves the old local copy as it is | `sync` in `server/src/adapters/git/simple-git.ts` still fetches before it resets, and `pnpm exec vitest run test/repo-intel-resync.test.ts` in `server/` passes |
| 404 for a repository of another workspace | `pnpm exec vitest run test/repo-intel-resync.it.test.ts` in `server/` passes, and covers both endpoints |

**Branch check:** every repository that was cloned before this fix needs one re-sync first.

1. `curl -s http://localhost:3001/repos` lists them. Those with a `clone_path` need a re-sync, those without one don't. Name them to the user.
2. For each one: "Rebuild index" on one of its PRs, or `curl -s -X POST http://localhost:3001/repos/<id>/resync`. Then read `curl -s http://localhost:3001/repos/<id>/index-state` until `resync.state` is `done`.
3. `default_branch` in `/repos` must be the branch that GitHub calls the default one. `git ls-remote --symref https://github.com/<full_name>.git HEAD` shows it, and only reads.

That plan also expects this change to be committed. The user does that.

**Docs:** T6 corrects the statements that this change makes wrong. There is no new or reworked page for `doc-writer`, only the status of the spec.

**For the user at the end:** the text under "How a client sees that a re-sync failed" in "Contracts".

## For the test writer

**Git, with real repositories.** Every repository, the outer one included, is created in a new folder under the system's temporary folder, never inside DevDigest. Use an empty `HOME`, as `useEmptyHome` in this file does.

- `server/test/git-adapter-safety.test.ts` - changed - AC-27 - **git never works on a parent folder.** Set-up: an outer repository with one commit, an uncommitted change, a remote whose address has a user name in it, and a branch that its remote also has. The clone folder lies inside it.
  - Two kinds of broken clone: the folder is missing, and the folder has files but no `.git`.
  - For both, call `hasClone` (expected `false`) and every method that runs git in a clone: `fetchPullHead`, `sync`, `getDefaultBranch`, `currentHead`, `diff`, `diffNameOnly`, `blame`, `log` (expected: rejects).
  - After each call, the outer repository has the same HEAD, uncommitted change, remote address and refs as before.
  - Break check: without the guard, the case for `sync` must fail.
- the same file - AC-27 - `hasClone` is `true` for a real clone inside the outer repository, and the methods work there
- the same file - AC-5, AC-27 - `clone` on a folder without `.git` clones again
- the same file - AC-13 - **a renamed default branch:** clone with depth 1, rename the branch in the source, change its `HEAD`, add a commit. `getDefaultBranch` gives the new name, and `sync` with it moves HEAD and the files to the new commit. A second `clone` call, which only fetches, then works too
- the same file - AC-13 - a default branch that was never `main`, and one with a slash in its name
- the same file - AC-15 - `getDefaultBranch` rejects for a source without commits, for one whose `HEAD` points to no branch, and for one that has a branch called `HEAD` but no default branch
- the same file - AC-8 - `sync` with a branch that doesn't exist, and with a source that is gone: rejects, and HEAD and files are unchanged
- the same file - AC-28 - a reset that stops halfway, for example with a read-only subfolder: rejects with the first error, and the files that could be written are back at the old commit. Skip it for the root user, as `indexer-pipeline.test.ts` does

**Index builds**

- `server/test/indexer-pipeline.test.ts` - changed:
  - the clone folder is missing - returns `failed`, saves nothing, deletes nothing (AC-11). Replaces the case that expects `partial`
  - full and incremental: the mark is saved before the first delete, and the last saved state is the result (AC-10)
  - full and incremental: an error while inserting leaves `failed` with an empty commit (AC-10)
  - a repository without code files whose final save fails: rejects, and `failed` stays saved (AC-10)
  - saving the mark fails: rejects, and nothing was deleted (AC-11)
  - an incremental run on a `failed` index, and on one with an empty commit, builds in full and never calls `advanceSha` (AC-12)
- `server/test/repo-intel-index-builds.test.ts` - new - `RunningIndexBuilds`: the first kept state counts, two builds at once, `replaceState`, and nothing is kept after success or an error
- `server/test/repo-intel-blast.test.ts` - changed - AC-10 - a saved `failed` state gives an empty map with `index_failed` and no commit. With a kept state, the map uses that state, also when the build starts between the two looks at the memory
- `mcp-server/test/blast-answer.test.ts` - changed if it has no such case - AC-10 - `index_failed` gives an empty map and its note

**Re-sync**

- `server/test/repo-intel-resync.test.ts` - changed, the name must stay. Its fake repository needs `saveDefaultBranch`:
  - the branch comes from git, not from the saved repository, and is saved after the download (AC-13, AC-14)
  - each reason: no branch found, a failed download, no `clonePath`, `hasClone` is `false`, a database error before the download, a failed save of the branch, a build that throws, and a build that returns a failure because git can't read the commit or the folder can't be listed (AC-5, AC-15, AC-27)
  - a failed download saves no branch and no index state (AC-8, AC-25). A deleted clone saves nothing either (AC-27)
  - a failed build doesn't call `sync` or any other git command that moves the clone again (AC-9)
  - a `partial` result is a success (AC-2)
  - the logger gets the original error once. The thrown error has our text only, and no `cause`, `code` or `status` (AC-24)
- `server/test/repo-intel-resync-tracker.test.ts` - new - with fake timers and a fake `enqueue`:
  - two starts in the same moment enqueue once and give one ID (AC-17)
  - joined at exactly 3 minutes, a new ID just after. The old one's late result doesn't change the new one's state (AC-18)
  - a failed `enqueue` rejects for both callers, and the next start works (AC-20)
  - `running` until the work ends, also after `done` rejected at the time limit, then `failed` with the right reason (AC-22)
  - `done` rejects before the work began: `failed` with `index_build_failed` (AC-5)
  - with a real `JobRunner` and a fake database, a failing re-sync runs once, without a retry (AC-22)
- `server/test/repo-intel-resync.it.test.ts` - new, real Postgres:
  - both endpoints answer 404 for a repository of another workspace and for an unknown one, no job is saved, and 422 for an id that isn't a UUID (AC-19)
  - `resync` is `null` at first, then `running`, then `done` with the same ID, and the other fields are still there (AC-20, AC-21)
  - a failed download: `failed` with `download_failed`, and no text of the original error in either answer (AC-21, AC-24)
  - `default_branch` in the database is the new name after a success, and the old one after a failed download (AC-14, AC-25)
  - **during a normal rebuild:** hold the build after its first delete, for example with an import graph that waits. `GET /pulls/:id/blast` then gives the old commit and not `index_failed`, while the saved row already says `failed`. After the build it gives the new state. Check it for a full and an incremental build
  - the same, but the app is closed and a new one is built on the same database, with the kept state dropped: the map is empty with `index_failed`, and the next re-sync builds in full (AC-10, AC-12)

**First clone**

- `server/test/repos-clone-job.it.test.ts` - new - AC-16, AC-26 - the first clone saves the branch that git names. If git names none, the job still succeeds with `main`, and an index job is queued. A second clone job doesn't change the branch

**Client**

- `client/src/lib/hooks/repo-intel.test.tsx` - changed, the name must stay:
  - `done` for its own ID calls `onRebuilt`. `updatedAt` alone changes nothing (AC-23)
  - another ID, `null`, `running` and a failed read keep it waiting (AC-23)
  - `failed` ends with `RebuildFailedError` and its reason, not with `RebuildTimeoutError`, and calls `onFailed` only (AC-5)
  - 3 minutes: `RebuildTimeoutError`, and `onTimedOut` only (AC-3)
  - no `jobId`, and a failed `POST`: a plain error, `onFailed`, no read of the state (AC-4)
  - the error is still there after leaving and coming back within 5 minutes, and gone after a new start (AC-7)
- `BlastRadiusCard.test.tsx` - changed - `stubApi` answers with a `jobId` and a `resync`:
  - each reason shows its exact text in the alert, between the warning and the list (AC-5, AC-6)
  - `index_build_failed` reloads every loaded map before the alert shows. `download_failed` and `not_cloned` reload none (AC-1, AC-8)
  - the map after a damaged index: the warning, "Indexed commit unknown", the rebuild button and the alert together (AC-10)
  - a `partial` index after a rebuild shows the warning and no alert (AC-2)
  - the cases listed under "Breaks" pass again

## For the reviewers

- **Architecture:**
  - `repo-intel` is an older module that gets `Container`. This change adds to it and doesn't convert it (backlog, "Not planned"). The two new classes take no container.
  - `runningIndexBuilds` is one instance per process on purpose, because the pipeline and two service instances share it.
  - The `GitClient` change is the same edit in both copies of `@devdigest/shared`, which differed before.
- **Security:**
  - every git command in a clone folder comes after the guard
  - the branch name comes from outside: it is used only inside full ref names, or after the check for a leading `-`
  - the token still goes only through the environment of one command, also for `ls-remote`
  - no original error reaches an answer or `jobs.error`

## Risks and open questions

- **Two index builds of one repository at once** - for example a rebuild during a refresh. They can still delete each other's rows, and one can fail or save a wrong `full`, as today. The state is now more often `failed` than wrongly `full`. Backlog item 19 covers it.
- **The `.git` folder exists but is damaged** - the re-sync says "Not cloned", and nothing outside the clone is touched. The refresh button can't repair this case, because `clone` only fetches when a `.git` exists. The user has to delete the clone's folder. AC-27 covers only a deleted `.git`.
- **A rename from `dev` to `dev/main`, or the other way round** - git can't keep both names in one clone, so the re-sync can fail as "Download failed". Deleting the clone's folder and pressing refresh fixes it. This is rare, so the plan adds no code for it.
- **After a rename, the refresh button fails until the next re-sync** - its fetch still asks for the old name. This is the same as today (D4).
- **The output of `git ls-remote --symref`** - git's documentation doesn't show the exact line. The tests with real repositories check it.
- **A git command that hangs** - the re-sync stays `running`, and a new one can start after 3 minutes (AC-18). Both then use the same clone.
