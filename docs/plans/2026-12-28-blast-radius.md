# Development Plan: Blast Radius

> Written before the change and not updated after it. For how things work now, read the code, `docs/` and `specs/`.

- **Goal:** On a PR's Overview tab, the reviewer sees which symbols sit in the changed files, who calls them, and which endpoints and cron jobs may depend on them. Claude Code gets the same map through `get_blast_radius`.
- **Packages:** `server/`, `client/`, `mcp-server/`. A change in `@devdigest/shared` also needs the `reviewer-core/` checks.
- **Assumptions:**
  - **Changed symbols** are all symbols declared in the changed files, as the assignment defines them.
  - **The clone scan in `getBlastRadius` is removed.** It breaks the "nothing is parsed again" criterion, and no feature calls the method yet.
  - **MCP leaves out Prior PRs.** They are a separate block that needs GitHub, not part of the map.
  - **The MCP tool makes the API load the PR first,** as the page does. The PR list saves no files, so the map of a PR nobody opened would be empty.
  - **`api.get(...)` is never read as an endpoint,** also in a project that names its router `api`. A missing endpoint is better than a wrong one.
  - **Escape closes only the graph.** Elsewhere it could discard a half-filled form.
  - **`notes` in the PR history stays empty and hidden,** because GitHub has no such data.
- **Out of scope:**
  - any model call, including the optional text summary
  - a graph library
  - a side-by-side layout with Intent
  - keeping the open graph in the URL
  - narrowing "changed symbols" to the edited lines
  - resolving path aliases such as `@/` in the indexer
  - loading more than 100 files of a PR (`server/docs/refactoring-backlog.md`, item 3)
  - finding a repo's real default branch for the rebuild (backlog item 8), and safe re-indexing (item 19)
  - the test PR, homework PR, demo video, commits and pushes, which the user does

**The user's decisions, in their words**

1. After the brainstorm:
   > Use a. C with the three changes (recommended): a modal sized to its content, three columns with callers grouped by file, and a way to show one symbol at a time.
   >
   > And we need to implement p1 p2 p3
2. On the size and the highlight. It replaces "a modal sized to its content":
   > I would like it to take almost all available size as in the screenshots [the four "Screenshot 2026-12-27 at ..." files]. It is important ot highlight as in the screenshots when we hover. If we need a library for this, we can use but porpose what the variants are, if not - then just take this into account.
3. On the columns. It replaces "three columns":
   > Put cron jobs in their own column like the screenshots
4. On the two open questions (endpoints: A, two steps; Prior PRs: A, one GraphQL request):
   > Use recommendations

## Requirements

**The card (P1)**

- **R1:** The Overview tab shows a Blast Radius card between Intent and the description. A slow or failed map never blocks the rest of the page.
- **R2:** The top line shows the number of changed symbols, callers, endpoints and cron jobs.
  - Callers are the sum of the symbols' caller counts, so the total matches the list.
  - An endpoint or cron job reached from several symbols counts once.
- **R3:** Each changed symbol with callers shows its callers as `file:line`, then its endpoints, then its cron jobs, which look different from endpoints (P3).
- **R4:** Clicking a `file:line` opens that line on GitHub in a new tab, at the commit that was indexed. If that commit is unknown, the reference is plain text.
- **R5:** A symbol's own file is never among its callers. Two changed files with a symbol of the same name are two entries, each with its own callers.
- **R6:** Each symbol shows at most 20 callers. If it has more, the card says "20 of N", and that endpoints of the hidden callers aren't listed.
- **R7:** Symbols are sorted by the rank of their most important caller, then by number of callers, then by name (P3).
- **R8:** Symbols can be collapsed and expanded (P3). All start open when the map shows 20 callers or fewer. Otherwise only the first one does.
- **R9:** Changed symbols without callers are one closed line with their number, which opens to show their names.

**States (P1, P2)**

- **R10:** The card has a separate message for each of these:
  - loading
  - failed to load, with "Try again"
  - the PR has no saved changed files
  - no indexed symbols in the changed files
  - symbols found, but no callers
- **R11:** When the index is incomplete, an indicator with the reason shows next to whatever was found. "No callers" is then never stated as a fact. This covers:
  - a partial index
  - a failed or missing index
  - indexing switched off
  - a repository above the 5,000-file limit
  - an import graph that couldn't be built
- **R12:** The card always shows which commit was indexed, also when the index is complete, because a complete index can be old.
- **R13:** A button next to that commit, and next to the indicator when it shows, rebuilds the index from the newest code on the default branch (P3).
  - It is disabled while the page waits, and the map reloads when the rebuild ends.
  - It rebuilds an incomplete index even when the repository has no new commits.
  - If the index is still incomplete afterwards, the indicator stays. If nothing changes within 3 minutes, the card says the rebuild didn't finish.
  - It isn't shown when indexing is switched off.
- **R14:** The card says so when the map covers only part of the PR:
  - "N changed code files aren't in the index", for files the PR adds or an old index doesn't know
  - "the map covers X of Y changed files", when DevDigest saved fewer files than the PR has

**Reading, not parsing (P2)**

- **R15:** The map comes only from the saved index. Without a usable index, the answer is empty with a reason, and the repository is not scanned. One log line per request names the index status, the indexed commit, the counts and the time taken.
- **R16:** The answer passes the `BlastRadius` contract, and `degraded` and `reason` reach the card. `BlastRadius` itself doesn't change: the answer is `BlastRadius` plus extra fields. An unknown PR, or one from another workspace, returns 404. An id that isn't a UUID returns 422.

**What counts as a caller, an endpoint and a cron job**

- **R17 (tests):**
  - A test that calls a changed symbol is a real caller. It is listed with a "test" mark, after all other callers, so it never pushes one out of the 20.
  - Endpoints and cron jobs found in test files are never listed.
- **R18 (client code):**
  - A client file that calls a changed client function is a normal caller.
  - A request such as `api.get("/agents")` is not an endpoint, because it calls one instead of declaring it. Such lines are no longer saved as endpoints.
- **R19 (comments and unusual paths):**
  - Endpoints and cron jobs written in comments don't count.
  - An endpoint whose path is on the line after `app.get(` is found.
  - A path with a variable, such as `POST /findings/:id/${action}`, is a real endpoint and is shown as written.
- **R20 (two steps):** Endpoints and cron jobs come from the caller's own file, and from files that import the caller's file.

R18 and R19 change what the index saves, so an existing index gets them at its next rebuild.

**The graph (P3)**

- **R21 (size and layout):** The "Graph" button shows only when there are callers. It opens a modal that fills the window except for a small margin on every side, with the page behind it dimmed and blurred.
  - The graph has four columns: symbols, caller files with their callers inside, endpoints, and cron jobs. Each column has a heading with its count.
  - The graph keeps its normal size. A small one sits in the middle and isn't stretched.
  - The legend is at the bottom left, the close button at the top right.
- **R22 (lines):** Every line is backed by data. A line to an endpoint or a cron job starts at the caller's file and means "reached through this file", and the legend says so. No line joins an endpoint to a cron job.
  - Each endpoint and each cron job has a row of its own across both columns. A cron job's line crosses the endpoint column in its own row, where there is no endpoint box, so it never touches or passes behind one.
- **R23 (one symbol):** A selector shows all symbols or one. It appears when at least two symbols have callers. It starts on "all" with 20 callers or fewer, otherwise on the first symbol. If the map reloads while the graph is open, the selection stays as long as that symbol still exists, and goes back to the start value if it doesn't.
- **R24 (highlight):** Pointing at any box, or focusing it with the keyboard, keeps its whole path at full strength and gives the path's lines the accent color. Everything else fades strongly but stays in place. It works in both directions:
  - from a symbol: its callers, their files, and the endpoints and cron jobs reached through them
  - from a caller: the symbols it calls, its file, and that file's endpoints and cron jobs, but not the other callers in the file
  - from a file: all callers in it, the symbols they call, and its endpoints and cron jobs
  - from an endpoint or a cron job: every file it is reached through, their callers, and the symbols those call
  - Leaving the box, or moving the focus out of the graph, restores the whole graph. The mouse wins over the focus.
  - Pointing at a symbol also shows a tooltip with its name, kind and file. Every other box shows its full text, because long text is cut.
- **R25 (Prior PRs):** A collapsible "Prior PRs touching these files" block sits at the bottom of the card. It lists up to 10 merged PRs, newest first, each with number, title, author, merge date and shared files, and a link to GitHub.
  - The current PR is left out.
  - For a merged PR, only PRs merged before it are listed.
- **R26:** The block loads separately, so it never delays the map. It has its own message for each case: no prior PRs, no GitHub token, and GitHub failed or timed out, with "Try again".
- **R27:** The 20 files with the most changed lines are checked. If the PR has more, the block says so.

**MCP tool (P1, P2)**

- **R28:** `get_blast_radius` takes `repo` and `pr` and returns the same map as the card: totals, symbols with callers, endpoints and cron jobs, names of symbols without callers, the indexed commit, and the notes from R11 and R14.
- **R29:** It has a short description that says when to call it, refuses unknown arguments, and sets `readOnlyHint: true`. An unknown PR gives the existing error that names some known PR numbers.
- **R30:** The answer is compact. Above 30 symbols with callers, it returns the 30 highest-ranked with a note, and the totals still cover all of them.

**Text and docs**

- **R31:** All labels come from `blast.json`.
- **R32:** A new spec describes this behavior, and the docs that describe the placeholder tool, the facade and the data flow are corrected.

**The graph, continued**

- **R33 (large and empty graphs):**
  - A graph taller or wider than the modal scrolls inside it, in both directions. The column headings stay visible while scrolling down and move with their columns while scrolling sideways. The selector, the legend and the close button never scroll away.
  - Without cron jobs or endpoints, that column stays, with the heading "0 cron jobs" or "0 endpoints" and the text "None found".
- **R34 (dialog):** The graph closes with Escape, the close button or a click outside it. Focus moves into it, stays inside, and returns to the "Graph" button. It has a name for screen readers. The other dialogs keep their size, and none of them starts closing with Escape.

**How P3's "Tree / Graph switch" is covered:** by the "Graph" button and the modal, which replace the switch on purpose. `view.graph` labels the button. `view.tree` stays unused.

## Current state

**Server**

- `server/src/modules/repo-intel/service.ts:220` - `getBlastRadius`. Without a usable index it scans the clone (`:236-303`): remove that part. `tryPersistentBlast` (`:315`) reads the index: change. Only `server/test/repo-intel-facade-degraded.test.ts` calls it.
- `server/src/modules/repo-intel/service.ts:386` - the limit of 20 cuts the whole map, not each symbol: change.
- `server/src/modules/repo-intel/service.ts:143` - `resyncRepo`: does nothing for an incomplete index without new commits: change.
- `server/src/modules/repo-intel/repository.ts:205` - `tryGetIndexState`: gives no reason for a `partial` index: change. `:503` `getResolvedCallers` drops the file of the symbol: change. `:440` `getFileRankFor` has a row for every indexed file: reuse for R14.
- `server/src/db/schema/repo-intel.ts:55` - `file_edges` with an index on `to_file`: reuse for the second step. No schema change.
- `server/src/modules/repo-intel/constants.ts:30` - `MAX_CALLERS_PER_SYMBOL`, `:49` `BFS_DEPTH`, `:39` `INDEXER_VERSION`: reuse, and raise the version.
- `server/src/adapters/codeindex/extract.ts:182` - `extractEndpoints` reads line by line and accepts `api.get(`. `:202` `extractCrons` also reads comments: change both.
- `server/src/adapters/depgraph/index.ts:100` - `buildEdges` hides a crash and returns `[]`, so the index is saved as `full`: change. Both callers already catch an error (`pipeline/full.ts:216`, `pipeline/incremental.ts:219`).
- `server/src/modules/reviews/smart-diff/constants.ts:47` - the patterns for test paths: move to `_shared`, because modules can't import each other.
- `server/src/modules/intent/` - the module to follow: `ports.ts`, `repository.ts:11` (`findPr`), `routes.ts`, and `wiring.ts:11` for a logger.
- `server/src/adapters/linear/linear-issue-tracker.ts:70` - how to check a GraphQL answer and hide its errors: follow.
- `server/src/adapters/github/octokit.ts:29` and `server/src/adapters/mocks.ts:138` - the GitHub client and its mock: extend. The installed `octokit` package can send GraphQL.
- `server/src/modules/pulls/routes.ts:325` - the `github_unavailable` error without a token: follow.

**Contract**

- `server/src/vendor/shared/contracts/brief.ts:78` - `BlastRadius`, `:114` `PrHistory`: keep unchanged.
- `server/src/vendor/shared/contracts/review-api.ts:62` - responses that extend a contract from `brief.ts`: follow. `client/src/vendor/shared/contracts/review-api.ts` has the same block.

**Client**

- `client/src/app/repos/[repoId]/pulls/[number]/page.tsx:164` - the Overview tab: add the card.
- `client/src/app/repos/[repoId]/pulls/[number]/_components/IntentCard/IntentCard.tsx:54` - the card to follow.
- `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/_components/DiffGroup/DiffGroup.tsx:66` - a header with `aria-expanded` to follow.
- `client/src/domains/reviews/queries.ts:9` - a key that follows the PR's commit and files: follow.
- `client/src/domains/conventions/mutations.ts:12` - a long action whose state survives leaving the page: follow.
- `client/src/lib/hooks/repo-intel.ts:41` - `useResyncRepoIntel`: no component uses it, so extend it.
- `client/src/lib/github-urls.ts:16` and `:24` - `githubPrUrl` and `githubBlobUrl`: reuse.
- `client/src/vendor/ui/kit/Modal.tsx:4` - only a pixel width, no Escape, focus handling or name: extend. Six feature dialogs use it.
- `client/messages/en/blast.json` - unused labels: extend.

**MCP**

- `mcp-server/src/tools/get-blast-radius.ts:14` - the placeholder: replace.
- `mcp-server/src/lookup.ts:52` - `findPull` with the error for an unknown PR: reuse.
- `mcp-server/src/review-list.ts` - a pure answer builder to follow.

**The index today** (read-only queries, 2026-12-28)

- `Anna-Voronina/dev-digest`: `full`, but 96 commits behind `origin/main`. `acme/payments-api` was never indexed.
- PR 1 has 82 symbols, 23 of them with callers, and 2 endpoints in one step or 10 in two. `getContext` has 8 caller files and 27 endpoints.
- No symbol has more than 10 caller files. The only two stored cron jobs come from a comment and a test.

## Design decisions

- **Approach: C, a "Graph" button that opens a modal** - the list stays untouched, and the graph doesn't depend on the page layout. *Rejected:* A, list only - no graph. B, a switch in the card - the list disappears while the graph shows. *Based on:* brainstorm and the user's choices above
- **No library for the graph: HTML boxes and one SVG layer** - the columns are fixed, and the highlight only needs the set of connected boxes and lines. *Based on:* the brainstorm report and the user's "if not - then just take this into account"
- **The layout is calculated, not measured** - boxes have fixed sizes, so a pure function gives every position. It can be tested without a browser and needs no effect. *Based on:* `react-best-practices`, "Derive, Don't Store"
- **Endpoints and cron jobs share one sequence of rows** - it keeps cron lines away from endpoint boxes without any line routing. *Based on:* the user's third decision and `Screenshot 2026-12-27 at 21.57.55.png`, where `0 3 * * *` has its own row
- **`BlastRadiusResponse` extends `BlastRadius`** - nothing breaks, and the client gets fields that are always there instead of optional ones. *Based on:* `PrIntentRecord` in `review-api.ts`, and `zod` rule `schema-avoid-optional-abuse`
- **`getBlastRadius` changes, not the `blast` module** - the limits stay in `repo-intel/constants.ts`, and only the facade may read index tables. *Based on:* `server/src/modules/repo-intel/README.md`, "Facade"
- **The `blast` module describes the facade's answer in its own types** - modules can't import each other, and TypeScript matches them by shape. *Based on:* `onion-architecture`, "Other modules, jobs and events"
- **Client logic goes in `client/src/domains/blast/`,** although the assignment names `client/src/lib/hooks/`. *Based on:* `client/AGENTS.md`, "Conventions"
- **The rebuild waits inside the mutation** - its state then survives leaving the tab. *Based on:* `client/INSIGHTS.md`, 2026-12-21 "A mutation that runs for a minute or more"
- **Prior PRs: one GraphQL request** - the database has no merge dates, and files only for opened PRs. REST needs about 50 requests per page view. *Based on:* the user's fourth decision

## Contracts

**`contracts/review-api.ts`, the same text in both copies (T1)**

```ts
/** Why the map may be incomplete. The values are those of repo-intel's `DegradedReason`. */
export const BlastDegradedReason = z.enum([
  'flag_off', 'index_failed', 'index_partial', 'repo_too_large', 'no_data',
]);

/** A caller, with the endpoints and cron jobs reached through its file. */
export const BlastCallerImpact = BlastCaller.extend({
  is_test: z.boolean(),
  endpoints: z.array(z.string()),
  crons: z.array(z.string()),
});

/** One changed symbol with callers. `callers` is limited, `caller_count` is not. */
export const BlastSymbolImpact = DownstreamImpact.extend({
  file: z.string(),
  callers: z.array(BlastCallerImpact),
  caller_count: z.number().int(),
});

/** Response of `GET /pulls/:id/blast`. `downstream` has only the symbols with callers, most important first. */
export const BlastRadiusResponse = BlastRadius.extend({
  downstream: z.array(BlastSymbolImpact),
  totals: z.object({
    symbols: z.number().int(),
    callers: z.number().int(),
    endpoints: z.number().int(),
    crons: z.number().int(),
  }),
  degraded: z.boolean(),
  /** Set only when `degraded` is true. */
  reason: BlastDegradedReason.nullable(),
  /** The commit that file lines belong to; null when unknown. */
  indexed_sha: z.string().nullable(),
  coverage: z.object({
    /** Files the PR has on GitHub. */
    files_total: z.number().int(),
    /** Files of the PR that are saved in DevDigest. */
    files_saved: z.number().int(),
    /** Saved code files that the index doesn't have. */
    files_not_indexed: z.number().int(),
  }),
});

/** Response of `GET /pulls/:id/history`: merged PRs that changed the same files, newest first. */
export const PrHistoryResponse = PrHistory.extend({
  files_checked: z.number().int(),
  files_total: z.number().int(),
});
```

Each schema also exports its inferred type under the same name, as in the rest of the file.

**`GitHubClient` in `adapters.ts`, both copies (T5)**

```ts
export interface PullTouchingFiles {
  number: number;
  title: string;
  author: string;
  merged_at: string;
  /** Which of the requested paths it changed. */
  paths: string[];
}

export interface PullsTouchingFiles {
  /** When the PR we ask for was merged; null while it isn't. */
  currentMergedAt: string | null;
  pulls: PullTouchingFiles[];
}

/** Merged PRs in the recent history of these paths on the default branch. One request, unsorted. */
findPullsTouchingFiles(repo: RepoRef, prNumber: number, paths: string[]): Promise<PullsTouchingFiles>;
```

**Facade types in `server/src/modules/repo-intel/types.ts` (T3)**

```ts
export interface BlastChangedSymbol {
  file: string;
  name: string;
  kind: string;
  /** All callers found, before the limit per symbol. */
  callerCount: number;
}

export interface BlastCallerRow {
  file: string;
  symbol: string;
  viaSymbol: string;
  /** The changed file that declares `viaSymbol`. */
  viaFile: string;
  line: number;
  rank: number;
  isTest: boolean;
}

export interface BlastResult {
  changedSymbols: BlastChangedSymbol[];
  callers: BlastCallerRow[];
  impactedEndpoints: string[];
  /** By caller file: what is reached through it in at most BFS_DEPTH steps, without test files. */
  factsByFile: Record<string, { endpoints: string[]; crons: string[] }>;
  /** Null when no index was saved. */
  indexStatus: IndexStatus | null;
  indexedSha: string | null;
  /** Changed files of a supported type that the index doesn't have. */
  notIndexedFiles: string[];
  degraded: boolean;
  reason?: DegradedReason;
}
```

**Endpoints**

| Request | Result |
|---|---|
| `GET /pulls/:id/blast` | 200 `BlastRadiusResponse`, also without a usable index. 404 for an unknown PR or another workspace. 422 when the id isn't a UUID |
| `GET /pulls/:id/history` | 200 `PrHistoryResponse`. 404 and 422 as above. 400 `github_unavailable` without a token. 502 `external_service_error` when GitHub fails or times out. At most 30 requests a minute |

**MCP answer**

```ts
{
  repo: string;
  pr: number;
  indexed_commit: string | null;
  totals: { symbols: number; callers: number; endpoints: number; crons: number };
  symbols: {
    symbol: string;
    file: string;
    caller_count: number;
    callers: { name: string; at: string; test?: true }[]; // at: "src/a.ts:12"
    endpoints: string[];
    crons: string[];
  }[];
  symbols_without_callers: string[];
  notes?: string[];
}
```

- **Breaks:** `client/src/app/repos/[repoId]/pulls/[number]/page.test.tsx` - its fake API answers `[]` to the new requests, so the tests that open Overview fail - fixed by the test writer
- **Breaks:** `mcp-server/test/get-blast-radius.test.ts` (first case) and `mcp-server/test/server.test.ts` (description, annotations and instructions) - they check the placeholder - fixed by the test writer

## Tasks

### T1. The shared contract has the two new responses

- **Covers:** R14, R16, R27
- **Side:** contract
- **Depends on:** none
- **Risk:** low - only additions
- **Files it owns:**
  - `server/src/vendor/shared/contracts/review-api.ts` - changed - the block from "Contracts"
  - `client/src/vendor/shared/contracts/review-api.ts` - changed - the same block
- **Skills:** `onion-architecture`, `zod` (`references/type-export-schemas-and-types.md`, `references/object-extend-for-composition.md`)
- **Insights:** `client/INSIGHTS.md` 2026-12-14, "Module not found" - the client imports only types from `@devdigest/shared`, never these schemas.
- **Steps:**
  1. In each copy, import `BlastCaller`, `BlastRadius`, `DownstreamImpact` and `PrHistory` from `./brief.js`, and add the block after `SmartDiffResponse`. Make the same edit in both. Don't copy one file over the other.
  2. Leave `brief.ts` unchanged.
- **Existing tests to run:** `pnpm exec vitest run test/contracts.test.ts` in `server/` - passes
- **Done when:**
  - `pnpm typecheck` passes in `server/` and `client/`, and `npm run typecheck` and `npm test` pass in `reviewer-core/`
  - both copies contain the same new block, and `brief.ts` has no diff

### T2. The index saves correct endpoints and says when it is incomplete

- **Covers:** R11, R13, R18, R19
- **Side:** backend
- **Depends on:** none
- **Risk:** medium - new patterns run over whole files that strangers wrote
- **Files it owns:**
  - `server/src/adapters/codeindex/extract.ts` - changed - endpoints and cron jobs
  - `server/src/adapters/depgraph/index.ts` - changed - reports a failure
  - `server/src/modules/repo-intel/pipeline/full.ts` - changed - the 5,000-file limit makes the index partial
  - `server/src/modules/repo-intel/pipeline/incremental.ts` - changed - the same
  - `server/src/modules/repo-intel/repository.ts` - changed - the reason for a partial index
  - `server/src/modules/repo-intel/service.ts` - changed - `resyncRepo` only
  - `server/src/modules/repo-intel/constants.ts` - changed - version 3
  - `server/docs/refactoring-backlog.md` - changed - item 9
- **Skills:** `onion-architecture`, `drizzle-orm-patterns`, `security`
- **Insights:** `server/INSIGHTS.md` 2026-12-21, "A regex on uploaded text with adjacent optional repeats" - repository files are untrusted text up to 400 KB. Every repeat in the new pattern needs an upper limit.
- **Steps:**
  1. `extractEndpoints`: blank out lines that match `LINE_COMMENT`, then match the route pattern over the whole text instead of line by line, so a path on the next line is found.
     - Accept `app`, `router`, `fastify` and `server`, no longer `api`.
     - Limit every repeat: whitespace to 200 characters, the type argument to 500, the path to 500 and to one line. Don't put two whitespace repeats next to each other.
     - Keep the `method`/`url` object pattern per line, but skip comment lines.
     - Keep a path with `${...}` as written.
  2. `extractCrons`: skip lines that match `LINE_COMMENT`.
  3. `adapters/depgraph/index.ts` holds a NUL byte inside the template string of `key`, so `Edit` refuses the file. First replace that byte with the escape `\0` through a shell command, for example `perl -pi -e 's/\x00/\\0/g'`. Check with `git diff` that only this line changed.
  4. In `buildEdges`, let the error through instead of returning `[]`, and correct the comments that say "never throws". An empty file list still returns `[]`.
  5. `runFullIndex`: when `walk.stats.bounded > 0`, the status is `partial`, `stats.degradedReason` is `'repo_too_large'`, and the result's `reason` is `'repo_too_large'` unless there is already one. `runIncremental`: keep the stats of its `walkClone` call and do the same.
  6. `tryGetIndexState`: for status `partial`, return `degradedReason` from the stats, or `'index_partial'`. `degraded` stays unset for `partial`, as today.
  7. `resyncRepo`: when the repo has no clone, return `runFullIndex(...)`, which saves a state row and still answers `no_clone`. After a successful sync, call `runFullIndex` if a saved state exists and isn't `full`, otherwise `runIncremental`.
  8. Raise `INDEXER_VERSION` to 3 and add a line to its comment that says why.
  9. In `server/docs/refactoring-backlog.md`, item 9, remove `adapters/depgraph/index.ts` from the list of files with a NUL byte.
- **Existing tests to run:** `pnpm exec vitest run test/extract.test.ts test/indexer-pipeline.test.ts test/indexer-walk.test.ts test/repo-intel-resync.test.ts test/repo-intel-facade-degraded.test.ts` in `server/` - all pass
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass in `server/`
  - a throwaway script outside the repo shows that `extractEndpoints` finds `GET /repos/:id/index-state` in `server/src/modules/repo-intel/routes.ts`, and nothing in `client/src/lib/hooks/core.ts`
  - the same script shows that `extractEndpoints` takes under 1 second for a 400 KB text of `app.get` followed by spaces, and for one of repeated `app.get<`
  - `grep -c` for a NUL byte finds none in `adapters/depgraph/index.ts`

### T3. The facade returns a complete map from the saved index only

- **Covers:** R5, R6, R11, R14, R15, R17, R20
- **Side:** backend
- **Depends on:** T2, because both change `service.ts` and `repository.ts`
- **Risk:** medium - it decides what the whole feature shows
- **Files it owns:**
  - `server/src/modules/repo-intel/types.ts` - changed - the types from "Contracts"
  - `server/src/modules/repo-intel/helpers.ts` - new - the pure rules
  - `server/src/modules/repo-intel/repository.ts` - changed - two reads
  - `server/src/modules/repo-intel/service.ts` - changed - `getBlastRadius`
  - `server/src/modules/_shared/constants.ts` - new - `TEST_PATH_PATTERNS`
  - `server/src/modules/reviews/smart-diff/constants.ts` - changed - uses `TEST_PATH_PATTERNS`
  - `server/src/modules/repo-intel/README.md` - changed - the facade and the resync
  - `server/dependency-cruiser/known-layer-violations.json` - changed - only through `pnpm check:layers:update`
- **Skills:** `onion-architecture` (`examples.md`, "Using another module"), `drizzle-orm-patterns`
- **Insights:** `server/INSIGHTS.md` 2026-12-26, "Deciding from a file's path what to hide" - the PR's author chooses the paths. Use the test patterns only to mark and order callers and to leave out facts, never to hide a caller.
- **Steps:**
  1. Move the three patterns of the `tests` rule to `TEST_PATH_PATTERNS` in `_shared/constants.ts`, and use it in `CLASSIFICATION_RULES`. The rules and their order stay the same.
  2. `getResolvedCallers`: also return the reference's `declFile`. Add `getImporters(repoId, files)`, which returns the `file_edges` rows whose `to_file` is one of the files. An empty list returns `[]` without a query.
  3. In `helpers.ts`, add pure functions:
     - `isTestPath(path)`
     - one that turns the resolved callers into rows. It names the enclosing function, removes repeats by file, function, symbol and declaring file, and keeps the lowest line. It sorts by: not a test first, then rank, then file, then line. It counts each symbol's callers, then keeps `MAX_CALLERS_PER_SYMBOL` per symbol and declaring file.
     - one that merges the facts of the files reached from each caller file. A test file never adds facts.
  4. `getBlastRadius`: read the index state once.
     - Indexing off → an empty map, `degraded: true`, reason `flag_off`.
     - No state, or status `degraded` or `failed` → an empty map with `degradedReason`, or `no_data`.
     - `partial` → the map, `degraded: true`, with `degradedReason`.
     - `full` → the map, `degraded: false`.
     - An empty list of changed files still returns the index status and commit.
  5. Second step: starting from the caller files that aren't tests, read importers with `getImporters` until `BFS_DEPTH` is reached. The caller's own file is step 1. Then read the facts of all reached files with one query.
  6. `notIndexedFiles`: the changed files whose extension is in `SUPPORTED_EXT` and that have no row in `getFileRankFor`.
  7. Remove the clone scan, `enclosingSymbolName` and the imports nothing uses any more. Keep `readClone`, which `getCallerSignatures` needs. Correct the comments at the top of the class and above the method.
  8. Run `pnpm check:layers:update`. The diff must only delete entries.
  9. In the README, describe `getBlastRadius` (index only, two steps, 20 callers per symbol) and `resync` (rebuilds an incomplete index in full).
- **Existing tests to run:** `pnpm exec vitest run test/repo-intel-facade-degraded.test.ts test/smart-diff-helpers.test.ts test/smart-diff-service.test.ts test/prompt-callers.test.ts` in `server/` - all pass
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass in `server/`
  - `getBlastRadius` and the functions it calls contain no use of `codeIndex`, `readClone` or a parser
  - no number for the limit or the depth is written outside `constants.ts`
  - the diff of `known-layer-violations.json` only deletes lines

### T4. `GET /pulls/:id/blast` returns the map

- **Covers:** R2, R3, R5, R6, R7, R11, R14, R15, R16
- **Side:** backend
- **Depends on:** T1, T3
- **Risk:** low - follows the `intent` module
- **Files it owns:**
  - `server/src/modules/blast/types.ts` - new - `BlastPr`, `IndexBlast`
  - `server/src/modules/blast/ports.ts` - new - `BlastPrStore`, `BlastIndexReader`, `BlastLogger`
  - `server/src/modules/blast/helpers.ts` - new - the mapping
  - `server/src/modules/blast/service.ts` - new - `BlastService`
  - `server/src/modules/blast/repository.ts` - new - `BlastRepository`
  - `server/src/modules/blast/wiring.ts` - new - `createBlastService(container)`
  - `server/src/modules/blast/routes.ts` - new - the route
  - `server/src/modules/index.ts` - changed - one import and one entry
  - `server/README.md` - changed - the API map
- **Skills:** `onion-architecture` (`examples.md`, "A small module from start to finish"), `fastify-best-practices` (`rules/serialization.md`), `drizzle-orm-patterns`, `zod`, `security`
- **Insights:** `server/INSIGHTS.md` 2026-12-20, "Supersedes 2026-12-13, 2026-12-14 and 2026-12-19 entries" - queries go in the module's own repository, not in the route.
- **Steps:**
  1. `types.ts`: `BlastPr` with id, number, `filesCount`, `repoId`, the repo's owner and name, and files with path, additions and deletions. `IndexBlast` describes the parts of `BlastResult` that this module reads.
  2. `ports.ts`: `findPr(workspaceId, prId)`, `getBlastRadius(repoId, changedFiles)`, and a logger with `info(details: object, message: string)`.
  3. `repository.ts`: `findPr` joins the PR with its repo and filters both by workspace, as in `intent/repository.ts`.
  4. `helpers.ts`: `buildBlastRadius(blast, coverage)` is pure and returns `BlastRadiusResponse`.
     - Group the callers by declaring file and symbol name. `downstream` has only symbols with callers, `changed_symbols` has all of them.
     - Each caller gets the endpoints and crons of its file. The symbol's lists are their union without repeats, in the order of its callers.
     - Sort the symbols by the highest rank among their callers, then by `callerCount`, then by name, then by file.
     - `totals.callers` is the sum of `callerCount`. Endpoints and crons are counted once each.
     - `summary` is a plain sentence made from the totals.
     - `files_total` is the larger of the PR's `filesCount` and its number of saved files.
  5. `service.ts`: `getBlastRadius(workspaceId, prId, logger)` throws `NotFoundError` for a missing PR and calls the facade exactly once, also without files. It writes one log line with the index status, indexed commit, number of changed files, totals and duration in ms. The message says that the saved index was read and nothing was parsed.
  6. `routes.ts`: `IdParams` for the params, `BlastRadiusResponse` as the response schema for 200, `getContext`, one service call. Pass `req.log` as the logger.
  7. Add `blast` to the "Repo intelligence" group of the API map in the README.
- **Existing tests to run:** `pnpm exec vitest run test/routes-smoke.test.ts test/contracts.test.ts` in `server/` - passes
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass in `server/`
  - `service.ts` contains one call of `getBlastRadius` on the port, and no import from another module's folder
  - the module contains no LLM, git or GitHub call

### T5. `GET /pulls/:id/history` returns the prior PRs

- **Covers:** R25, R26, R27
- **Side:** backend
- **Depends on:** T4, because both change the `blast` module
- **Risk:** high - the GraphQL request has never been tried with the token saved in DevDigest
- **Files it owns:**
  - `server/src/vendor/shared/adapters.ts` - changed - the port method and its types
  - `client/src/vendor/shared/adapters.ts` - changed - the same edit
  - `server/src/adapters/github/octokit.ts` - changed - the method
  - `server/src/adapters/mocks.ts` - changed - the mock, with an option for the answer and one for an error
  - `server/src/modules/blast/constants.ts` - new - 20 files, 10 PRs
  - `server/src/modules/blast/helpers.ts` - changed - two pure functions
  - `server/src/modules/blast/service.ts` - changed - `getPriorPulls`
  - `server/src/modules/blast/wiring.ts` - changed - `getGitHub`
  - `server/src/modules/blast/routes.ts` - changed - the route
  - `server/README.md` - changed - the API map and the list of routes with a tighter rate limit
- **Skills:** `onion-architecture`, `fastify-best-practices`, `zod` (`references/parse-never-trust-json.md`), `security`
- **Insights:**
  - `server/INSIGHTS.md` 2026-12-25, "Supersedes the 2026-12-21 'Letting an LLM adapter's error reach a route' entry in part" - Octokit's messages must not reach the client. Throw an `ExternalServiceError` with our own text.
  - `server/INSIGHTS.md` 2026-12-23, "tests built the app with `buildApp()`" - the mock must cover the new method, or a test could call GitHub.
- **Steps:**
  1. Add the types and the method from "Contracts" to both copies of `adapters.ts`.
  2. In `octokit.ts`, send one GraphQL request through the existing client:
     - Pass owner, name, number and every path as GraphQL variables. Only the aliases (`f0`, `f1`, ...) are built in code.
     - Ask for the repository's `id`, the current PR's `mergedAt`, and the default branch from `defaultBranchRef`. Don't use the stored default branch, which is always `main`.
     - For each path, ask for its last 10 commits, and for each commit up to 5 associated PRs with number, title, author, `mergedAt` and `baseRepository { id }`.
     - Check the answer with zod. Keep only merged PRs whose base repository has the same `id`, because in a fork GitHub can return PRs of the original repository. Merge the same PR from several paths.
     - A missing author becomes `unknown`.
     - Limit the call to 10 seconds, with one retry. Turn every failure into an `ExternalServiceError` with our own text.
     - Without paths, return an empty list and send nothing.
  3. In `helpers.ts`: one function picks the 20 files with the most added and deleted lines, then by path. The other one leaves out the current PR and, if that is merged, every PR merged at the same time or later. It sorts by merge date, newest first, keeps 10, and maps to `PrHistoryItem` with `notes: ''`.
  4. `getPriorPulls(workspaceId, prId)`: `NotFoundError` for a missing PR. When the client can't be created, throw `AppError('github_unavailable', ..., 400)`, as `pulls/routes.ts` does.
  5. The route: `IdParams`, `PrHistoryResponse` for 200, and `rateLimit` with 30 requests a minute.
- **Existing tests to run:** `pnpm exec vitest run test/github-read-text-file.test.ts test/adapters.test.ts test/settings-test-connection.test.ts test/intent-service.test.ts` in `server/` - all pass
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass in `server/`, and `pnpm typecheck` passes in `client/`
  - `npm run typecheck` and `npm test` pass in `reviewer-core/`
  - no path, owner or number is put into the text of the query

### T6. The client can load the map and the prior PRs, and rebuild the index

- **Covers:** R4, R8, R9, R13, R23, R26, R31, R32
- **Side:** UI
- **Depends on:** T1
- **Risk:** medium - the rebuild has several endings
- **Files it owns:**
  - `client/src/domains/blast/service.ts` - new - two requests
  - `client/src/domains/blast/queries.ts` - new - two queries, and the refresh of the map
  - `client/src/domains/blast/constants.ts` - new - thresholds, and message keys for the reasons
  - `client/src/domains/blast/utils.ts` - new - rules for the list
  - `client/src/lib/hooks/repo-intel.ts` - changed - `useResyncRepoIntel` waits for the rebuild
  - `client/messages/en/blast.json` - changed - all texts of T7, T9 and T10
  - `client/docs/data-flow.md` - changed - two keys, and what a rebuild refreshes
  - `client/README.md` - changed - the PR page's requests in the route map
- **Skills:** `frontend-architecture` (`examples.md`, "Refreshing another domain"), `react-best-practices`, `next-best-practices`
- **Insights:**
  - `client/INSIGHTS.md` 2026-12-21, "A mutation that runs for a minute or more" - give the rebuild a `mutationKey`, read `useIsMutating`, and refresh from the hook's own `onSuccess`.
  - `client/INSIGHTS.md` 2026-12-22, "Supersedes the 2026-12-20 'every failed mutation already shows a toast' entry in part" - the card shows the error itself, so set `SHOWS_OWN_ERROR_META` and read the last error with `useMutationState`.
- **Steps:**
  1. `queries.ts`:
     - the map: key `["blast", prId, headSha, sorted paths]`, with `placeholderData` for the same PR, as in `domains/reviews/queries.ts`. Export the shared start of the key, and `useInvalidateBlastRadius(prId)`.
     - the prior PRs: key `["pr-history", prId, headSha]`, fresh for 5 minutes.
  2. `constants.ts`:
     - `EXPAND_ALL_MAX_CALLERS = 20`, for R8 and R23. It decides what starts open, and isn't the server's limit per symbol.
     - `BLAST_REASON_KEYS: Record<BlastDegradedReason, string>`.
  3. `utils.ts`: `getSymbolKey(file, name)`, `listSymbolsWithoutCallers(blast)`, and `countShownCallers(downstream)`. All pure.
  4. `useResyncRepoIntel(repoId, { onRebuilt })`: read `updatedAt`, send the resync, then read the state every 2 seconds until `updatedAt` changes.
     - It fails after 3 minutes, and at once when the server answers `degraded: true`.
     - One failed read of the state doesn't end the wait.
     - On success, refresh `["repo-intel-state", repoId]` and call `onRebuilt`.
     - Add `useIsResyncingRepoIntel(repoId)` and `useLastResyncError(repoId)`, as in `domains/conventions/mutations.ts`.
  5. `blast.json`: keep the existing keys, use ICU plurals for the counts, and add texts for:
     - **the card:** title, the five states of R10, the five reasons, the two notes of R14, the indexed commit, an unknown commit, "20 of N" with its explanation, the "test" mark, and symbols without callers
     - **the rebuild:** button, running, didn't finish
     - **the graph:** title, the four column headings with counts, "None found", the legend with "reached through this file", the selector's label and "All symbols", and a label for each kind of box
     - **prior PRs:** title, the three states of R26, "Try again", merged date, shared files, and "20 of N files checked"
  6. Update the tables in `data-flow.md` and the diagram in `client/README.md`.
- **Existing tests to run:** `pnpm test` in `client/` - passes
- **Done when:**
  - `pnpm typecheck` passes in `client/`
  - no query key is written twice, and `domains/blast/` imports no other domain
  - every key in `BLAST_REASON_KEYS` exists in `blast.json`

### T7. The Overview tab shows the Blast Radius card with the list

- **Covers:** R1, R2, R3, R4, R6, R8, R9, R10, R11, R12, R13, R14, R17, R31
- **Side:** UI
- **Depends on:** T6
- **Risk:** medium - many states
- **Files it owns** (in `client/src/app/repos/[repoId]/pulls/[number]/`):
  - `_components/BlastRadiusCard/BlastRadiusCard.tsx`, `index.ts` - new - the card and its states
  - `_components/BlastRadiusCard/_components/BlastTotals/BlastTotals.tsx`, `index.ts` - new - the top line
  - `_components/BlastRadiusCard/_components/BlastIndexStatus/BlastIndexStatus.tsx`, `index.ts` - new - commit, indicator, notes, rebuild button
  - `_components/BlastRadiusCard/_components/BlastSymbolRow/BlastSymbolRow.tsx`, `index.ts` - new - one symbol with its callers, endpoints and cron jobs
  - `_components/BlastRadiusCard/_components/UncalledSymbols/UncalledSymbols.tsx`, `index.ts` - new - the closed line of R9
  - `page.tsx` - changed - the card between `IntentCard` and `OverviewTab`
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`, `security`
- **Insights:**
  - `client/INSIGHTS.md` 2026-12-26, "Showing a full-page error on `isError`" - show the error only when there is no map yet. A failed reload keeps the old one.
  - `client/INSIGHTS.md` 2026-12-24, "The whole page scrolls into empty space" - an element with `sr-only` text needs a positioned parent.
- **Steps:**
  1. `BlastRadiusCard` takes `prId`, `repoId`, `repoFullName`, `headSha` and `paths`. Build it like `IntentCard`: a labelled `section` with `Card` and `SectionLabel`.
  2. Choose the message in this order: loading, failed without data, no saved files, no symbols, no callers, the list. When the map is incomplete, the "no symbols" and "no callers" messages say that some may be missing.
  3. `BlastIndexStatus` shows even when there is nothing to list. While a rebuild runs, its text is in a `role="status"` element that is always there. Its error is a `role="alert"`. Hide the button for `flag_off`.
  4. `BlastSymbolRow`: a header button with `aria-expanded`, the symbol's name, its file and the caller count. Then the callers as a list, the endpoints as `Badge` with the `Globe` icon, and the cron jobs as `Badge` with the `Clock` icon and `--warn`. Order: callers, endpoints, cron jobs.
  5. Links: `githubBlobUrl(repoFullName, indexed_sha, file, line)` in `MonoLink`. Without `indexed_sha` or `repoFullName`, plain text. Long paths wrap inside the card.
  6. Which rows start open is decided from the first map. Keep the user's own choices in state by symbol key, so a reload doesn't undo them.
  7. The "Graph" button comes with T9. Don't add an inactive one.
- **Existing tests to run:** `pnpm test` in `client/` - passes except in `page.test.tsx`, where the tests that open Overview fail on purpose
- **Done when:**
  - `pnpm typecheck` passes in `client/`
  - no text for the user and no number 20 is written in these components
  - no component imports `service.ts`, and no new file is named `styles.ts` or `helpers.ts`

### T8. `Modal` can fill the window and handles focus

- **Covers:** R21, R34
- **Side:** UI
- **Depends on:** none
- **Risk:** medium - six feature dialogs use it
- **Files it owns:**
  - `client/src/vendor/ui/kit/Modal.tsx` - changed - two optional props, a name and focus handling
  - `client/docs/refactoring-backlog.md` - changed - what is left of the `Modal` and `Drawer` item
- **Skills:** `frontend-architecture`, `react-best-practices` ("Accessibility")
- **Insights:** `client/INSIGHTS.md` 2026-12-21, "A popover's search input doesn't get focus on open" - `SearchableSelect` renders its menu in a portal outside the dialog, but its key events still reach the dialog through React. Handle Tab only when the event's target is inside the dialog's own element.
- **Steps:**
  1. Add `size?: "default" | "full"`, by default `"default"`. `full` ignores `width`, fills the window except for the existing 28px padding, blurs the page behind it, and gives its content a definite height, so that the content can scroll by itself. The default size keeps today's styles exactly.
  2. Add `closeOnEscape?: boolean`, by default `false`. It works only together with `onClose`.
  3. For every dialog: name it by its title with `aria-labelledby`. On opening, move focus to the dialog, unless something inside it already has the focus. Tab and Shift+Tab stay inside. On closing, return the focus to the element that had it, if it is still on the page.
  4. A small edit keeps the file's inline styles.
  5. In the backlog, change the last item of section 5: `Drawer` still needs all three, and `Modal` still needs Escape in the form dialogs, without losing typed text.
- **Existing tests to run:** `pnpm test` in `client/` - passes, the smoke test and the tests of the convention skill dialog included. If T7 is already in, `page.test.tsx` fails as described there.
- **Done when:**
  - `pnpm typecheck` passes in `client/`
  - no file that uses `Modal` had to change
  - without the new props, the style objects of the dialog and the backdrop are the same as before

### T9. The graph opens near full-screen and highlights a path

- **Covers:** R21, R22, R23, R24, R33, R34
- **Side:** UI
- **Depends on:** T7, T8
- **Risk:** high - jsdom has no layout, so only a real browser shows whether it is right
- **Files it owns:**
  - `client/src/domains/blast/types.ts` - new - the graph's types
  - `client/src/domains/blast/constants.ts` - changed - the sizes
  - `client/src/domains/blast/utils.ts` - changed - build, layout and highlight
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/_components/BlastGraphModal/BlastGraphModal.tsx`, `index.ts` - new - the dialog, selector and legend
  - `.../BlastGraphModal/_components/BlastGraph/BlastGraph.tsx`, `index.ts` - new - headings, boxes and lines
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/BlastRadiusCard.tsx` - changed - the "Graph" button
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`
- **Insights:** `client/INSIGHTS.md` 2026-12-24, "The whole page scrolls into empty space" - the scrolling element needs `position: relative`.
- **Steps:**
  1. Look at `Screenshot 2026-12-27 at 21.57.55.png`, `21.58.08.png` and `21.58.17.png` in the repo root. Differences on purpose: callers are grouped by file, and no line joins an endpoint to a cron job.
  2. `buildBlastGraph(downstream)` is pure. It returns the boxes, and a list of paths: symbol, caller, file, and an endpoint or cron job, or none when the file reaches nothing. A box with the same content exists once.
  3. `layoutBlastGraph(graph)` is pure and returns the total size, each box's position and each line's curve.
     - **Sizes:** columns 220, 320, 280 and 200 px wide with gaps of 96 px, so that the graph fits a 1440 px window. A file box has a header for its path and one line per caller.
     - **Rows:** symbols and files stack from the top, in the order of the list. Endpoints and cron jobs share one sequence of rows: go through the files in order, and give each endpoint, then each cron job of that file, the next free row if it has none yet. A row holds one box, in its own column.
     - **Lines:** a line runs from the symbol to the caller's line inside the file box, and from the file box to the endpoint or cron job. A line to a cron job bends only between the second and third column, then runs straight along its own row.
  4. `getHighlightedIds(graph, activeId)` is pure. It returns the ids of all boxes and lines on the paths that contain the active box.
  5. `BlastGraph`: boxes are HTML at the calculated positions. One SVG behind them has the lines, with `aria-hidden`.
     - Colors: symbols `--accent`, files `--border-strong`, endpoints `--ok`, cron jobs `--warn`. Lines are neutral, and `--accent` while highlighted. Everything outside the path gets a strong fade through its opacity only, so nothing moves.
     - Keep the hovered and the focused box in state. The active one is the hovered box, or else the focused one. Leaving a caller for its file box highlights the file.
     - Callers and file paths are links to GitHub, or plain text without a commit. Symbols, endpoints and cron jobs get `tabIndex={0}`, `role="group"` and an `aria-label` with their text and what they are connected to.
     - `title`: name, kind and file for a symbol, the full text for the others.
  6. Headings: one row above the boxes, with the same column positions, sticky at the top of the scrolling element, with an opaque background. Count callers, not files, in the second one. An empty column shows "None found" under its heading.
  7. `BlastGraphModal`: `Modal` with `size="full"`, `closeOnEscape` and a title. The selector (`SelectInput`) is above the scrolling element and the legend below it, at the left. Center a small graph with auto margins, so that a large one can still be scrolled to its start.
  8. The selection is a symbol key or "all". During render, replace a key that no longer exists with the start value. Don't use an effect.
  9. The button shows only with callers, and uses `view.graph` as its text.
- **Existing tests to run:** `pnpm test` in `client/` - passes except in `page.test.tsx`, as in T7
- **Done when:**
  - `pnpm typecheck` passes in `client/`, and `client/package.json` has no diff
  - the three graph functions use no DOM and no hook
  - a throwaway script or test outside the repo shows that no line to a cron job crosses an endpoint box, for a graph with 3 files, 5 endpoints and 2 cron jobs

### T10. The card lists prior PRs that touched the same files

- **Covers:** R25, R26, R27
- **Side:** UI
- **Depends on:** T9, because both change the card, and on the GraphQL check after T5
- **Risk:** low - one block with a separate request
- **Files it owns** (in `client/src/app/repos/[repoId]/pulls/[number]/_components/BlastRadiusCard/`):
  - `_components/PriorPulls/PriorPulls.tsx`, `index.ts` - new - the block
  - `BlastRadiusCard.tsx` - changed - shows the block
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`, `security`
- **Insights:** `client/INSIGHTS.md` 2026-12-26, "Showing a full-page error on `isError`" - keep an already loaded list when a reload fails.
- **Steps:**
  1. A closed header button with `aria-expanded`, the `History` icon, the title and the number of PRs. Its request starts with the card. The block shows also when the map has no callers or couldn't be loaded.
  2. While it loads, or after an error, the header has no number. The messages show inside the opened block.
  3. The error code `github_unavailable` gives the text about the missing token. Any other error gives "Couldn't load" with "Try again".
  4. Each PR: number and title as a link from `githubPrUrl`, author, merge date and shared files. Titles are text from strangers: show them as plain text, never as Markdown.
  5. Show "20 of N files checked" when `files_total` is larger than `files_checked`.
- **Existing tests to run:** `pnpm test` in `client/` - passes except in `page.test.tsx`, as in T7
- **Done when:**
  - `pnpm typecheck` passes in `client/`
  - the map's query and this one don't wait for each other: neither has the other's result in `enabled`

### T11. `get_blast_radius` returns the map in Claude Code

- **Covers:** R28, R29, R30, R32
- **Side:** backend (`mcp-server/`)
- **Depends on:** T1, for the shape of the answer
- **Risk:** low - follows `get_findings`
- **Files it owns:**
  - `mcp-server/src/tools/get-blast-radius.ts` - changed - the real tool
  - `mcp-server/src/blast-answer.ts` - new - builds the answer, pure
  - `mcp-server/src/api-client.ts` - changed - `loadPull` and `getBlastRadius`
  - `mcp-server/src/api-schemas.ts` - changed - the fields this server uses
  - `mcp-server/src/constants.ts` - changed - limits and server instructions
  - `mcp-server/src/server.ts` - changed - passes `api`
  - `mcp-server/README.md` - changed - tool table, example, limits
  - `mcp-server/AGENTS.md` - changed - no longer a placeholder, and the new file
- **Skills:** `security` (the package uses zod 4, so apply only the parts of `zod` that hold for both versions)
- **Insights:**
  - `mcp-server/INSIGHTS.md` 2026-12-27, "Changing an API answer that this package reads" - its tests use a fake API, so call the tool once against the real one in the final checks.
  - `mcp-server/INSIGHTS.md` 2026-12-27, "Adding a tool" - `z.strictObject`, and pass `context.mcpReq.signal` to every request.
- **Steps:**
  1. The tool: `findRepo`, `findPull`, then `loadPull`, then `getBlastRadius`, inside `runTool`. `loadPull` is `GET /pulls/:id` with `PULLS_TIMEOUT_MS`. It makes the API save the PR's current files, as opening the page does.
  2. Description, exactly: "Show what a pull request may affect: who calls the symbols in its changed files, and the endpoints and cron jobs they lead to. Call it before reviewing a PR, or when the user asks what a change can break. Callers are file:line at the indexed commit. Free: it reads DevDigest's saved index and calls no model."
  3. `annotations: { readOnlyHint: true, openWorldHint: true }`, as `get_findings`, because the API syncs with GitHub. The two fields and their descriptions stay.
  4. `blast-answer.ts` builds the answer from "Contracts". At most 30 symbols with callers and 100 names without. Notes, in our own words with numbers only, for:
     - an incomplete index, with one text per reason
     - files that aren't in the index, and files that aren't saved
     - symbols or names left out, and callers left out
     - a PR without saved files, no indexed symbols, or no callers
  5. Names, paths and endpoints appear only as JSON values, never in a note.
  6. `SERVER_INSTRUCTIONS`: add "for the code a PR may affect" to the reasons to use it, and name the blast radius among what quotes repository content. Stay under 512 characters.
- **Existing tests to run:** `npm test` in `mcp-server/` - passes, except the first case of `test/get-blast-radius.test.ts` and the checks of the description, annotations and instructions in `test/server.test.ts`, which fail on purpose
- **Done when:**
  - `npm run typecheck` passes in `mcp-server/`
  - "placeholder" and "not available yet" appear nowhere in `mcp-server/src/`, `README.md` or `AGENTS.md`
  - there is no import from `@devdigest/shared` and no `console.log`

## Order

Only the order of the tasks. The steps, stops and reviews around them are in `.claude/agents/README.md`, "Steps".

1. T1, T2 and T8, in parallel
2. T3, T6 and T11, in parallel
3. T4 and T7, in parallel
4. T5 and T9, in parallel
5. **Check the GraphQL request before T10.** The main session starts the app and calls `curl -i http://localhost:3001/pulls/<prId>/history` for two PRs of `Anna-Voronina/dev-digest`, one open or new and one merged. The app uses its saved token, so nobody has to read the key.
   - Expected: 200, at least one PR that really changed one of the files, and never the PR itself.
   - A 502, a refused token or missing PRs → stop. The choice between GraphQL, REST and local data goes back to the user.
6. T10

- **Migration:** None. Raising `INDEXER_VERSION` takes effect at the next rebuild of a repository.

## Final checks

**Commands**

- `server/`: `pnpm typecheck && pnpm check:layers && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`
- `client/`: `pnpm typecheck && pnpm test`
- `reviewer-core/`: `npm run typecheck && npm test`
- `mcp-server/`: `npm run typecheck && npm test`
- `e2e/`: `npm run typecheck`, then `./scripts/e2e.sh` from the root

**In the running app**

1. **Rebuild first.** Open any PR of `Anna-Voronina/dev-digest` and use the card's rebuild button. Expected: the indexed commit changes to the newest one on `main`, and the map reloads by itself. `curl http://localhost:3001/repos/<repoId>/index-state` shows `status: "full"` and `indexerVersion: 3`. The page's existing repo refresh isn't enough, because it doesn't move the clone.
2. **P1 test PR.** The user opens a small PR that touches `server/src/modules/_shared/context.ts`. A comment is enough. Expected: `getContext` with about 11 callers, all `routes.ts` files, and their endpoints below. `server/src/modules/settings/helpers.ts` is a smaller example: `rowsToSettings` with 2 caller files.
3. **Links.** Click two callers. Expected: GitHub opens the exact line, and the line calls the symbol.
4. **Log.** Reload the page and read the API log. Expected: one line that names the saved index, its status and commit, and no clone, index or model activity.
5. **Incomplete index.** Open PR 482 of `acme/payments-api`. Expected: the "not indexed" reason with the rebuild button, and no claim that there are no callers. After a click, the indicator stays, because the repository has no clone.
6. **Graph in a real browser,** with a small map (2 symbols or fewer) and with PR 1, in the dark and the light theme:
   - It fills the window with a small margin. The small map is centered and not stretched.
   - Hovering a symbol, a caller, a file and an endpoint highlights as in `Screenshot 2026-12-27 at 21.58.08.png`, and nothing moves.
   - Tab reaches the boxes and highlights the same way. Escape closes it, and the focus is back on "Graph".
   - PR 1 scrolls in both directions in a 1000 px wide window. Headings, selector, legend and close button stay reachable.
   - The cron column says "0 cron jobs" and "None found".
7. **Cron jobs.** This repository has no real ones. To see a cron line in the browser, import a repository that has one, or accept that only tests cover it. The user decides for the video.
8. **Other dialogs.** Open "Create agent", "Delete skill" and a run's full prompt. Expected: the same size as before, Escape doesn't close them, and Tab stays inside.
9. **MCP.** Restart the `devdigest` server and ask Claude Code for the blast radius of the test PR. Expected: the same totals, callers and endpoints as the card. Ask for a PR number that doesn't exist. Expected: the error that names known PRs.

**Docs**

- Statements this change makes wrong, and the task that corrects them:
  - `server/src/modules/repo-intel/README.md`, "Facade" and "Routes" - T3
  - `server/README.md`, API map and rate limits - T4, T5
  - `client/docs/data-flow.md` and `client/README.md` - T6
  - `client/docs/refactoring-backlog.md` - T8. `server/docs/refactoring-backlog.md` - T2
  - `mcp-server/README.md` and `mcp-server/AGENTS.md` - T11
- For `doc-writer`: a new page `docs/specs/blast-radius.md` with the requirements above, plus a "Use when" line in the root `AGENTS.md`. Known limits to include:
  - callers that import through an alias such as `@/` are missing, so counts for `client/` can be too low
  - files the PR adds aren't in the index, and at most 100 files of a PR are saved
  - endpoints declared in a changed file itself aren't listed, only those reached through callers
  - an endpoint found in two steps may not run the changed code, for example `/health`, because `app.ts` imports the reviews service
  - during a rebuild, another open page can show an emptier map
- For the main session: the PR text says which sub-agent did what, and the user pastes it.

## For the test writer

**Server, unit**

- `server/test/extract.test.ts` - changed
  - a path on the next line, and one after a type argument over several lines - found
  - `api.get("/agents")` and `api.post<T>("/repos", body)` - not found
  - an endpoint and a cron job in a comment - not found
  - a path with `${action}` - kept as written
  - 400 KB of `app.get` with spaces, and of repeated `app.get<` - each under 1 second
- `server/test/indexer-pipeline.test.ts` - changed
  - `buildEdges` fails - full and incremental runs both end as `partial`
  - more than 5,000 files - `partial` with the reason `repo_too_large`
- `server/test/repo-intel-resync.test.ts` - changed
  - a `partial` index and an unchanged commit - a full run
  - no clone - answers `no_clone` and saves a state row
- `server/test/repo-intel-blast.test.ts` - new - the facade with a fake repository
  - 25 callers of one symbol and 1 of another - 20 and 1 callers, with the counts 25 and 1
  - tests come after other callers, also with a higher rank, and are marked
  - the same name in two changed files - callers stay separate
  - endpoints from the caller's file and from its importer - found; three steps away or in a test file - not found
  - `partial`, `degraded`, no state, switched off - the right `degraded` and `reason`, and `codeIndex` is never called
  - a changed `.ts` file without a rank row - in `notIndexedFiles`; an `.md` file - not
- `server/test/blast-helpers.test.ts` - new - the mapping from the flat list to `downstream` (P2)
  - grouping, sorting, the totals, and unions without repeats
  - symbols without callers are only in `changed_symbols`
  - the result passes `BlastRadius` and `BlastRadiusResponse`
  - prior PRs: the 20 largest files, the current PR left out, only earlier ones for a merged PR, at most 10
- `server/test/blast-service.test.ts` - new
  - an unknown PR - `NotFoundError`; the facade is called exactly once, also without files; one log line
  - no token - `github_unavailable`; a GitHub failure - `ExternalServiceError`
- `server/test/github-pulls-touching-files.test.ts` - new - the adapter with a faked client
  - paths go in as variables, also one with quotes
  - unmerged PRs and PRs of another repository are left out, and one PR from two paths is merged
  - an unexpected answer and an error - our own text, without GitHub's message
- `server/test/smart-diff-helpers.test.ts` - no change, it must still pass

**Server, integration**

- `server/test/blast.it.test.ts` - new
  - a small saved index - the route's answer has callers, two-step endpoints and the right order
  - a PR of another workspace - 404 for both routes; an id that isn't a UUID - 422
  - `/history` with the mock - 200, and 400 without a token

**Client**

- `client/src/domains/blast/utils.test.ts` - new
  - symbols without callers, and the caller count
  - the graph: one box per file with its callers, one box per shared endpoint, a file without endpoints
  - the layout: no two boxes overlap, an endpoint and a cron job never share a row, and no cron line crosses an endpoint box
  - the highlight from each of the five kinds of box; from a caller, the other callers of its file are not included
- `client/src/lib/hooks/repo-intel.test.tsx` - new
  - `updatedAt` changes - `onRebuilt` runs; 3 minutes without a change - an error; `degraded: true` - an error; one failed read - it goes on waiting
- `BlastRadiusCard.test.tsx`, next to the component - new
  - every state of R10, each reason of R11, both notes of R14
  - "no callers" with an incomplete index isn't stated as a fact
  - links use the indexed commit; without it, plain text
  - 20 callers or fewer - all open; more - only the first; "20 of N"
  - the "Graph" button only with callers
- `BlastGraphModal.test.tsx`, next to the component - new
  - hover and focus highlight, and leaving restores the graph; hover wins over focus
  - the start value of the selector, choosing one symbol, and a symbol that disappears after a reload
  - headings with counts, "None found" without cron jobs, Escape closes
- `PriorPulls.test.tsx`, next to the component - new - the three states of R26, the list, the note about files, and a failed request that leaves the map in place
- `client/src/vendor/ui/kit/Modal.test.tsx` - new - name, focus on opening and closing, Tab stays inside, a portal menu still gets its keys, and Escape only with `closeOnEscape`
- `client/src/app/repos/[repoId]/pulls/[number]/page.test.tsx` - changed - its fake API needs answers for `/pulls/pr-1/blast` and `/pulls/pr-1/history`

**MCP and e2e**

- `mcp-server/test/get-blast-radius.test.ts` - changed - the requests in their order, the answer, each note, the limits, an unknown PR, an unknown argument, and an API error without its text
- `mcp-server/test/blast-answer.test.ts` - new - a repository name or path never appears in a note
- `mcp-server/test/server.test.ts` - changed - the new description, annotations and instructions, still under 512 characters
- `mcp-server/test/helpers/fixtures.ts` - changed - answers for `GET /pulls/:id` and `GET /pulls/:id/blast`
- `e2e/specs/02-repo-pulls-detail.flow.json` - changed - PR 482 shows the card with the "not indexed" text

## For the reviewers

- **Architecture:**
  - `blast` doesn't import from `repo-intel`, and only the facade reads index tables
  - `TEST_PATH_PATTERNS` has one home, and Smart Diff's rules behave as before
  - both copies of `review-api.ts` and `adapters.ts` got the same edits
  - the layout and highlight rules are in `domains/blast/utils.ts`, not in components
- **Security:**
  - the patterns in `extract.ts` run over files up to 400 KB that strangers wrote
  - paths go into GraphQL only as variables, and no GitHub or token text reaches the client, the MCP answer or the log
  - both routes check the workspace, and `/history` has a rate limit
  - PR titles, paths and symbol names are shown as plain text, and in MCP notes never at all

## Risks and open questions

- **GraphQL may not work with the saved token** - checked after T5 and before T10. If it fails, the choice goes back to the user.
- **The graph's look can't be tested in jsdom** - its geometry is a pure function with tests, and the main session checks it in a real browser.
- **Two steps can list too much** - test files are left out, and the spec explains the limit. The depth is one constant.
- **A repository whose default branch isn't `main` can't be rebuilt** (backlog item 8) - the card then says after 3 minutes that the rebuild didn't finish.
- **The new `Modal` focus rules reach six other dialogs** - their sizes and Escape don't change, and final check 8 covers them.
- **An index saved before this change still has wrong endpoints,** such as client requests - final check 1 rebuilds it first.
- **Open questions:** None.
