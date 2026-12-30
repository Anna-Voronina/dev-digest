# `repo-intel` — the codebase indexer

`repo-intel` reads a cloned repository **once on clone** (and incrementally on
a re-sync, keyed by file content hash) and turns it into queryable facts: symbols,
the import graph, a PageRank-based file importance score, and a compact **repo
map** (the project skeleton). On a review it is only **read** — the index is
already computed, so adding context to a prompt costs no analysis at request time.

This is **starter infrastructure**: it works from day 1 (the **Indexed** badge),
but you don't write it. Later milestones build features _on top_ of its facade —
Blast Radius (L04), Conventions samples (L02), Onboarding reading-path (L05),
the Phantom-API gate (L06) — by calling `repoIntel.*`, not by re-indexing.

## Pipeline

```mermaid
flowchart LR
  CLONE["git clone / fetch"] --> WALK["walk.ts<br/>discover source files"]
  WALK --> AST["ast-grep adapter<br/>symbols + references"]
  AST --> EDGES["import graph<br/>(dependency-cruiser)"]
  EDGES --> RANK["rank.ts<br/>PageRank + git hotness → file rank"]
  RANK --> MAP["repo-map.ts<br/>compact repo skeleton (cached)"]
  AST --> DB[("Postgres<br/>symbols · references · file_edges · file_rank · repo_map_cache")]
  EDGES --> DB
  RANK --> DB
  MAP --> DB
```

Full vs incremental indexing lives in `pipeline/{full,incremental}.ts`; an
unindexed or partially-indexed repo degrades gracefully (the facade returns empty
results rather than throwing). The exception is `getBlastRadius`, which throws a
database error.

The repo map is saved per commit. A re-sync that brings no change to a JS or TS
file copies the maps of the previous commit to the new one, unchanged, and saves
the new commit in the same transaction. The previous commit's maps stay, because a
running review may still read one, and older ones are deleted.

## Facade (`repoIntel.*`)

Everything downstream reads through one facade (`service.ts`) so consumers never
touch the pipeline internals:

- `getRepoMap(repoId)` → the cached repo skeleton (fed into the **review prompt**).
- `getFileRank(repoId, files)` → importance percentile per changed file.
- `getCallerSignatures(repoId, files, limit)` → callers of changed symbols.
- `getBlastRadius(repoId, files)` → changed symbols, their callers, endpoints and cron jobs (used by L04). See below.
- `getUnresolvedReferences(repoId, …)` → phantom-symbol detection (used by L06).
- `getConventionSamples(repoId)` → top-ranked files for convention extraction (L02).

In the starter, only `getRepoMap` / `getFileRank` / `getCallerSignatures` are
wired — into `modules/reviews/run-executor.ts`, which adds the repo map and a
high-blast-radius note to the prompt. Toggled by `REPO_INTEL_ENABLED` (global)
and a per-agent `repo_intel` flag.

### `getBlastRadius`

- Reads the saved index only: nothing is parsed, and the clone isn't read.
- Callers are references that resolved to a changed file. A symbol's own file never counts.
- A reference resolves when exactly one file that its file imports exports the name. Type-only imports count.
- When no directly imported file exports the name, the files behind an imported index file (`index.ts` and the like) count too, over several index files in a row.
- Postgres cancels the resolution after 30 s (`RESOLVE_TIMEOUT_MS`). The index is then saved as `partial`, with `resolveFailed` in its stats, and references keep their earlier values. New ones stay unresolved.
- At most 20 callers per symbol and declaring file (`MAX_CALLERS_PER_SYMBOL`), test files last. `callerCount` is taken before the limit.
- Endpoints and cron jobs are found in two steps (`BFS_DEPTH`): the caller's file, then the files that import it directly, never through an index file. Test files never add any.
- Without a usable index (switched off, not built, `degraded` or `failed`) the map is empty, with `degraded: true` and a `reason`. A `partial` index gives the map with the same two fields, and so does an index of an older indexer version (reason `index_partial`).
- A database error is thrown, also when it happens while reading the index state.

### What makes an index `partial`

- A failed import graph, resolution or save (the original error is in the server log), a parse error, the soft time limit, or more than 5,000 files.
- A file over 400 KB is left out and a deleted file is cleared; neither makes the index `partial`. A renamed file counts as deleted at its old path.
- Full and incremental runs both leave out the folders in `EXCLUDED_DIRS`, such as `vendor/` and `dist/`.
- A repo without any JS or TS file is `full` with 0 files. It stays `partial` when every such file is too large.

## Failed and running builds

The rules are in [`specs/blast-radius.md`](../../../../specs/blast-radius.md).

- A build saves the index as `failed`, without a commit, before it deletes the first old row (`pipeline/replace.ts`). After an error or a restart, that state stays, and the next run builds in full.
- While a build runs, readers get the state from before it. It is kept in memory (`index-builds.ts`), so a normal rebuild never shows as failed.
- A build that fails after its mark shows as `failed` at once, also while another build of the repository runs. The exception: if the other build saved its result in between, the database keeps that result once both have ended, also when a restart of the API interrupts the first one ([backlog item 19](../../../docs/refactoring-backlog.md)).
- A clone folder that can't be listed saves and deletes nothing: the run returns `failed` with `clone_unreadable`. The original error is in the server log.
- A full build that can't read the current commit saves and deletes nothing either: it returns `degraded` with `git_head_failed`.
- The latest re-sync of each repository is only in memory (`resyncs.ts`), so a restart forgets it.

## Routes

Both answer 404 for an unknown repository and for one of another workspace.

- `GET /repos/:id/index-state` — index status (drives the **Indexed** badge) and the latest re-sync: its ID, state and failure reason.
- `POST /repos/:id/resync` — enqueue a resync and return its ID, or join a running one. It asks GitHub for the default branch, downloads it and re-indexes. An index that isn't `full` is rebuilt in full, also without new commits. After the download, and after a reset that stops halfway, the clone's working tree holds only the files of its commit (`git clean`). Only one re-sync at a time changes a clone's working tree. Downloads don't take turns, but when those of two re-syncs overlap in one clone, the second can fail on git's `.git/shallow.lock` as "Download failed". A git command that a signal ended counts as failed.
