# Development Plan: Smart Diff

> Written before the change and not updated after it. For how things work now, read the code, `docs/` and `specs/`.

- **Goal:** On Files changed, the user reads a PR's files grouped by role, sees which files have findings, and reads and handles each finding under its line of code.
- **Packages:** `server/`, `client/` (also `reviewer-core/` checks, because the shared contract changes)
- **Assumptions:** all approved by the user with the requirements
  - **Classifier:**
    - `dist/`, `build/`, `docs/`, `e2e/`, `.github/` and `.claude/` match only at the repo root. `test/`, `tests/`, `__tests__/` and `__snapshots__/` match at any depth. File-name patterns match in any folder.
    - Test patterns also cover `.js`, `.jsx` and `.tsx`. `e2e/README.md` stays in tests.
  - **Remembered choices:**
    - The order is kept in the URL (`?order=original`). Smart order is the default, also for unknown values.
    - Open files, open groups and the comments switch aren't remembered. Changing the order or tab resets which files are open.
  - **Findings:**
    - Dismissed cards start collapsed when the tab opens.
    - After new commits, a card can sit under the wrong line. If its file is no longer in the PR, the finding shows only on Agent runs.
    - If the newest review is deleted, that agent's previous one counts again, as on the PR list.
    - A collapsed `FindingCard` has two short rows, not strictly one line, because Agent runs stays unchanged.
  - **Demo:** no new agents or skills, so the seed doesn't change. The seeded PR #482 has no patches, so its findings show in the end-of-file block.
- **Out of scope:**
  - AI summaries and real split suggestions
  - Any change to the Agent runs tab or the PR list
  - Undoing Accept or Dismiss
  - `j`/`k`/`a`/`d` shortcuts on Files changed
  - PRs with more than 100 files (the app loads only the first 100)
  - A migration that detects findings from an older commit
  - The server's own diff parser (see "Risks and open questions")

## Requirements

"Latest round" means each agent's newest review. "Active finding" means a finding in the latest round that isn't dismissed. Accepted findings are active.

### P1

**Groups**

- **R1:** Files changed opens in Smart order, with five groups: core → tests → wiring → docs → boilerplate. Each header has the role label and file count.
- **R2:** All five headers always show, also with "0 files". An empty group can't be opened.
- **R3:** The first matching rule wins, in this order: boilerplate, `package.json`, tests, wiring, docs, then core for everything else.
- **R4:** Lock files, `package-lock.json` included, are boilerplate. `package.json` is wiring in any folder outside the boilerplate folders, so `e2e/package.json` is wiring too.
- **R5:** Clicking a header opens or closes its group. Docs and boilerplate start closed, also when they have findings. The other three start open.
- **R6:** File cards in every group follow today's rule: up to 200 changed lines start open.
- **R7:** Inside a group, files keep GitHub's order.
- **R8:** "Original order" shows one list in GitHub's order without group headers. Dots, line marks and cards stay.

**Findings**

- **R9:** After a review, a group header shows a red dot and the number of its files with active findings, open or closed. Two files with five findings show 2. At zero, there is no dot or number.
- **R10:** A file card shows a red dot next to its path if it has an active finding. The GitHub comment counter stays separate.
- **R11:** In an open file, each finding of the latest round appears under its start line as an open card, with severity, title and explanation. A finding that covers several lines belongs only to its first line.
- **R12:** Several findings on one line are stacked, the most severe first.
- **R34:** The "No newline at end of file" marker in a patch isn't shown as a line and isn't counted, so the line numbers after it are right.

**Loading and errors**

- **R13:** While the groups load, a placeholder shows in their place and the controls stay visible. If loading fails, the files show in original order with a short message and "Try again".
- **R14:** A file without a role in the response goes to core, so it is never hidden.
- **R15:** A PR without files shows today's "no changed files" message, without groups or an order switch.

**Submission**

- **R16:** The user opens the PR and records the video.

### P2

- **R17:** Patterns and role order live in one constants file. The classifier works without an HTTP request. Its "path → role" test table includes the three disputed cases and `package.json`.
- **R18:** `GET /pulls/:id/smart-diff` returns a valid SmartDiff, and both contract copies have the five roles:
  - It always returns five groups in role order, with files sorted by path.
  - `finding_lines` has the start lines of active findings, sorted and without repeats.
  - `split_suggestion` is `too_big: false`, the sum of added and deleted lines, and no splits.
- **R19:** An unknown PR, or one from another workspace, returns 404. An invalid id returns 422. A PR without saved files returns five empty groups.
- **R20:** The request never calls a model or GitHub, and grouping works before the first review.
- **R21:** A line with active findings has a colored bar on the left and a label on the right: blocker, warning or suggestion. With several findings, the most severe one decides. Only the first line of a finding is marked.
- **R22:** Accept and Dismiss work in the card, and everything updates without a page reload:
  - An accepted finding still counts.
  - A dismissed card stays, muted, but no longer affects the dot, counter, bar or label.
  - Buttons are disabled while saving. A failed save shows today's error toast and changes nothing.
- **R23:** A finding whose start line isn't in the patch appears in a separate block at the end of its file. This includes files without a patch.
- **R24:** One switch hides GitHub comments and finding cards, including both end-of-file blocks:
  - It starts on (visible), and its number counts both kinds.
  - It appears if there is at least one comment or finding card.
  - Dots, counters, bars and labels stay when it's off.
- **R25:** If the findings can't be loaded, a short message with "Try again" says so, and the files and groups still work.
- **R26:** A new spec describes this behavior, how it differs from the PR list (which still counts dismissed findings), and the older-commit limit.
- **R27:** The PR description, written at wrap-up, names the subagents and what plan-verifier checked. It also says that the UI doesn't read `finding_lines`.

### P3

- **R28:** The current group's header stays visible under the PR header while scrolling.
- **R29:** A finding card can be collapsed to its header, as on Agent runs.
- **R30:** Before the first completed review, one line says "No completed review yet. Run a review to see findings here." After a review without findings, the line is gone and there are no counters.
- **R31:** When all runs end, dots, counters and cards update without a page reload. If the PR has new commits, the files and groups update too, and the old groups stay visible until the new ones arrive.
- **R32:** All new labels come from `prReview.json` → `smartDiff`.
- **R33:** Group headers also have the mockup's colored square and short description, with new texts for tests and docs.

**Covered outside the tasks:** R16 (the user), R26 (`doc-writer`, step 9) and R27 (the main session, step 10). The other parts of R26 and R17's table are listed under "Final checks" and "For the test writer".

## Current state

**Server**

- `server/src/vendor/shared/contracts/brief.ts:120` - `SmartDiffRole` has three roles. `SmartDiff` is at `:144`. Extend the enum; the client copy has the same lines
- `server/src/vendor/shared/contracts/review-api.ts:23` - `ReviewRecord`, gets one field. `SmartDiffResponse` at `:82` already exists
- `server/src/modules/pulls/helpers.ts:60-90` - `ReviewRoundRow` and `pickLatestRoundReviewIds`, the latest-round rule. `reviews` can't import it (`no-cross-module` in `server/dependency-cruiser/layer-rules.cjs`), so it moves to `_shared/`
- `server/src/modules/pulls/routes.ts:129,136` - filters `kind = 'review'` in SQL, then calls the helper. Unchanged
- `server/src/modules/reviews/service.ts:167` - `reviewsForPull` builds the response through `reviewToDto`, its only caller
- `server/src/modules/reviews/helpers.ts:22,60` - `ReviewDto` and `reviewToDto`, get the new field
- `server/src/modules/reviews/repository.ts:33,41,66` - `getPull`, `getPrFiles` and `reviewsForPull` (newest first). Reuse through a port; no new query
- `server/src/modules/reviews/routes.ts:99` - the pattern for a read. No route in the server declares a response schema, so the new one doesn't either
- `server/src/platform/container.ts:120` - `reviewRepo`, for the wiring

**Client**

- `client/src/components/diff-viewer/DiffViewer/DiffViewer.tsx:30` - file cards keyed by index; change to the path
- `client/src/components/diff-viewer/FileCard/FileCard.tsx:33` - header, lines and outdated comments
- `client/src/components/diff-viewer/CodeLine/CodeLine.tsx:12` - one line with its threads
- `client/src/components/diff-viewer/comments.ts:34,63` - `lineKey` and `keysForLine`, reuse
- `client/src/components/diff-viewer/helpers.ts:12` - `parsePatch` counts the "No newline" marker as a context line
- `client/src/app/skills/[id]/_components/SkillEditor/_components/VersionsTab/_components/VersionDiffModal/VersionDiffModal.tsx:95` - the other user of `DiffViewer`. Must look the same
- `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/DiffTab.tsx` - the tab. Comments start hidden, and its texts are hardcoded
- `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/FindingCard.tsx:26` - reuse as is: Accept/Dismiss, collapse and `defaultExpanded` exist
- `client/src/app/repos/[repoId]/pulls/[number]/page.tsx:71,189` - reloads reviews and the PR when runs end, and renders `DiffTab`
- `client/src/lib/hooks/reviews.ts:81,169` - `usePrReviews` and `useFindingAction`, reuse
- `client/src/lib/severity.ts:29` - `sortBySeverity`, reuse
- `client/src/domains/conventions/hooks/useConventionsTab.ts` - the pattern for a choice kept in the URL
- `client/src/domains/intent/queries.ts` - the pattern for a domain query
- `client/messages/en/prReview.json:61` - the `smartDiff` texts. No code uses them yet

## Design decisions

- **Approach: 1A + 2A + 3A** - one rule for the latest round, one query behind everything the UI draws, one finding card, and a classifier that L08 can import. *Rejected:* 1B - the rule in two languages; 1C - only the last agent's findings after "Run all"; 2B - the shared viewer would depend on reviews; 2C - a second card to keep alike; 3B - `reviews` couldn't import the classifier. *Based on:* brainstorm and the user's choice
- **The smart-diff query key contains `head_sha`: `["smart-diff", prId, headSha]`** - a role depends only on the path, and files change with a new commit. The groups then reload by themselves after the PR did, when the server has already saved the new files. No action has to refresh them. *Based on:* `saveRefresh` is awaited before `GET /pulls/:id` answers (`server/src/modules/pulls/routes.ts:272`)
- **The UI uses only the role from the response** - files come from the PR in GitHub's order, findings from `usePrReviews`. *Based on:* choice 1A; `pr_files` is read without an order
- **The file dot follows from the notes** - a file has a dot if one of its notes has a `mark`. Dismissed findings get no mark, so the dot, bar and label can't disagree. *Based on:* R10, R21, R22
- **No glob library, plain anchored regular expressions** - none is installed, and paths come from the PR author, so the patterns must stay simple. *Based on:* `server/INSIGHTS.md`, 2026-12-21 "A regex on uploaded text with adjacent optional repeats"
- **New client domain `client/src/domains/reviews/`** - the `reviews` server module serves the endpoint, and the key is new. *Based on:* `frontend-architecture`, "Existing code"
- **The viewer files keep inline styles; new components use Tailwind** - *Based on:* `client/AGENTS.md`, "Conventions"

## Contracts

**Shared, both copies**

```ts
// contracts/brief.ts
export const SmartDiffRole = z.enum(['core', 'tests', 'wiring', 'docs', 'boilerplate']);

// contracts/review-api.ts, in ReviewRecord
/** One of its PR's latest round: the newest review of each agent. Always false for `kind: 'summary'`. */
is_latest_round: z.boolean(),
```

**Endpoint:** `GET /pulls/:id/smart-diff` → `200 SmartDiffResponse`, `404 not_found`, `422 validation_error`

**Server**

```ts
// server/src/modules/_shared/helpers.ts
export interface ReviewRoundRow { id: string; prId: string; agentId: string | null }
export function pickLatestRoundReviewIds(reviews: ReviewRoundRow[]): string[]; // moved, unchanged
/** Ignores summaries. `reviews` must be newest first. */
export function findLatestRoundReviewIds(reviews: (ReviewRoundRow & { kind: 'summary' | 'review' })[]): Set<string>;

// server/src/modules/reviews/smart-diff/types.ts
export interface SmartDiffPrFile { path: string; additions: number; deletions: number }
export interface SmartDiffReview {
  review: { id: string; prId: string; agentId: string | null; kind: 'summary' | 'review' };
  findings: { file: string; startLine: number; dismissedAt: Date | null }[];
}

// server/src/modules/reviews/smart-diff/ports.ts - `ReviewRepository` already matches it by shape
export interface SmartDiffReader {
  getPull(workspaceId: string, prId: string): Promise<{ id: string } | undefined>;
  getPrFiles(prId: string): Promise<SmartDiffPrFile[]>;
  reviewsForPull(prId: string): Promise<SmartDiffReview[]>;
}

// server/src/modules/reviews/smart-diff/helpers.ts
export function classifyFile(path: string): SmartDiffRole;
export function buildSmartDiff(files: SmartDiffPrFile[], reviews: SmartDiffReview[]): SmartDiff;

// server/src/modules/reviews/smart-diff/service.ts
export class SmartDiffService {
  constructor(deps: { reader: SmartDiffReader });
  getSmartDiff(workspaceId: string, prId: string): Promise<SmartDiff>;
}

// server/src/modules/reviews/wiring.ts
export function createSmartDiffService(container: Container): SmartDiffService;
```

**Classifier rules,** in this order. The first match wins, and no match means `core`:

| # | Role | Patterns |
| --- | --- | --- |
| 1 | boilerplate | `/\.lock$/`, `/(^\|\/)(pnpm-lock\.yaml\|package-lock\.json)$/`, `/^(dist\|build)\//`, `/(^\|\/)__snapshots__\//`, `/\.snap$/`, `/\.generated\.[^/]+$/`, `/\.min\.js$/` |
| 2 | wiring | `/(^\|\/)package\.json$/` |
| 3 | tests | `/\.(test\|spec)\.[jt]sx?$/`, `/(^\|\/)(test\|tests\|__tests__)\//`, `/^e2e\//` |
| 4 | wiring | `/(^\|\/)index\.[jt]s$/`, `/\.config\.[^/]+$/`, `/(^\|\/)tsconfig[^/]*\.json$/`, `/(^\|\/)\.eslintrc[^/]*$/`, `/(^\|\/)\.env[^/]*$/`, `/(^\|\/)docker-compose[^/]*\.yml$/`, `/^\.github\//`, `/^\.claude\//` |
| 5 | docs | `/\.md$/`, `/^docs\//`, `/(^\|\/)(README\|CHANGELOG)[^/]*$/`, `/(^\|\/)LICENSE$/` |

`\|` only escapes the table; in code it is `|`. `yarn.lock` is covered by `.lock`, and `*.it.test.ts` by `.test.`.

**Client: the viewer's slot**

```ts
// client/src/components/diff-viewer/notes.ts, types exported from the folder's index.ts
export interface IDiffLineMark { color: string; icon: IconName; label: string }

/** Extra content for one line, such as a review finding. The viewer doesn't know what it is. */
export interface IDiffNote {
  id: string;
  path: string;
  /** Line number in the new version of the file. */
  line: number;
  /** Marks the line and gives its file a dot; null for a note that no longer counts. */
  mark: IDiffLineMark | null;
  content: ReactNode;
}

export interface IDiffNotes {
  /** Notes on the same line show in this order; the first with a mark decides the line's mark. */
  items: IDiffNote[];
  /** When false, only the content is hidden: dots and marks stay. */
  isContentVisible: boolean;
  /** Accessible name of the file's dot. */
  markedFileLabel: string;
  /** Title of the block for notes without a matching line. */
  unplacedTitle: string;
}

export function placeNotes(
  notes: IDiffNote[],
  lines: Line[],
): { notesByKey: Map<string, IDiffNote[]>; unplacedNotes: IDiffNote[] };

// DiffViewer, FileCard: new optional prop `notes?: IDiffNotes`
```

**Client: the `reviews` domain**

```ts
// constants.ts
export const DIFF_ORDERS = ["smart", "original"] as const;
export type DiffOrderType = (typeof DIFF_ORDERS)[number];
export const SMART_DIFF_ROLE_META: Record<SmartDiffRole, { labelKey: string; descriptionKey: string; color: string }>;
export const COLLAPSED_ROLES: readonly SmartDiffRole[]; // docs, boilerplate
export const SEVERITY_MARK_KEYS: Record<Severity, string>;

// types.ts
export interface IFileGroup { role: SmartDiffRole; files: PrFile[] }

// service.ts, queries.ts
export function fetchSmartDiff(prId: string): Promise<SmartDiffResponse>;
export function getSmartDiffQueryOptions(prId: string | null, headSha: string); // key ["smart-diff", prId, headSha]
export function useSmartDiff(prId: string | null, headSha: string);

// utils.ts
export function groupFilesByRole(files: PrFile[], groups: SmartDiffGroup[]): IFileGroup[];
export function getLatestRoundFindings(reviews: ReviewRecord[]): FindingRecord[];
export function isActiveFinding(finding: FindingRecord): boolean;
export function getPathsWithActiveFindings(findings: FindingRecord[]): Set<string>;
export function hasCompletedReview(reviews: ReviewRecord[]): boolean;

// hooks/useDiffOrder.ts
export function useDiffOrder(): { order: DiffOrderType; setOrder: (nextOrder: DiffOrderType) => void };
```

- **Breaks:** nothing. The enum only grows, and no code uses `SmartDiffRole`. `is_latest_round` is required, but no code or test builds a `ReviewRecord`: `FindingsTab`, `ReviewRunAccordion` and `hooks/reviews.ts` only read it, and `POST /pulls/:id/review` always returns an empty `reviews` list. `server/test/contracts.test.ts:108` uses `core` and still passes.

## Tasks

T1-T7 are the P1 work, with the P2 parts that belong to the same code. T8 and T9 are P2. T10 and T11 are P3 and can be dropped.

### T1. The contract has five roles and marks the latest round

- **Covers:** R18 (contract part); prepares R1, R9, R11
- **Side:** contract
- **Depends on:** none
- **Risk:** low - only additions
- **Files it owns:**
  - `server/src/vendor/shared/contracts/brief.ts` - changed - five values in `SmartDiffRole`
  - `client/src/vendor/shared/contracts/brief.ts` - changed - the same edit
  - `server/src/vendor/shared/contracts/review-api.ts` - changed - `is_latest_round` in `ReviewRecord`
  - `client/src/vendor/shared/contracts/review-api.ts` - changed - the same edit
- **Skills:** `zod`, `onion-architecture`
- **Insights:** none
- **Steps:**
  1. Make the two edits from "Contracts" in the server copy, then the same edits in the client copy. Don't copy one file over the other: the packages have drifted elsewhere.
- **Existing tests to run:** `pnpm exec vitest run test/contracts.test.ts` in `server/` - passes
- **Done when:**
  - `diff server/src/vendor/shared/contracts/brief.ts client/src/vendor/shared/contracts/brief.ts` prints nothing for the `SmartDiffRole` line
  - Both `review-api.ts` files have `is_latest_round` with the same comment
  - `pnpm typecheck` in `server/` and `client/`, and `npm run typecheck` and `npm test` in `reviewer-core/`, pass

### T2. `GET /pulls/:id/reviews` marks the latest round

- **Covers:** R9, R11 (which findings count)
- **Side:** backend
- **Depends on:** T1
- **Risk:** low - one moved helper and one computed field
- **Files it owns:**
  - `server/src/modules/_shared/helpers.ts` - new - the moved rule and `findLatestRoundReviewIds`
  - `server/src/modules/pulls/helpers.ts` - changed - re-exports `pickLatestRoundReviewIds` and `ReviewRoundRow`
  - `server/src/modules/reviews/helpers.ts` - changed - `ReviewDto.is_latest_round`, set by `reviewToDto`
  - `server/src/modules/reviews/service.ts` - changed - `reviewsForPull` passes the value
  - `server/specs/pr-list.md` - changed - the helper's new place under "Code and tests"
- **Skills:** `onion-architecture`, with `examples.md` ("Using another module")
- **Insights:**
  - 2026-12-14 "The PR-list FINDINGS column is the latest review round" - only `kind='review'` counts. The list filters it in SQL, but `reviewsForPull` returns summaries too, so `findLatestRoundReviewIds` filters them itself
  - 2026-12-20 "PR-list queries written inside `pulls/routes.ts`" - don't touch the queries there
- **Steps:**
  1. Move `ReviewRoundRow` and `pickLatestRoundReviewIds` with their comment to `_shared/helpers.ts`. The name `helpers.ts` matters: `domain-stays-pure` reports another name. Re-export both from `pulls/helpers.ts`, so its route and test keep their imports.
  2. Add `findLatestRoundReviewIds`: keep `kind === 'review'`, call `pickLatestRoundReviewIds`, return a `Set`.
  3. Add a required `isLatestRound: boolean` parameter to `reviewToDto`, before the optional `agentName`. In `reviewsForPull`, work out the set once from the rows, which are already newest first.
- **Existing tests to run:** `pnpm exec vitest run test/pulls-helpers.test.ts test/reviews-helpers.test.ts`, and with Docker `pnpm exec vitest run test/reviews.it.test.ts` - pass
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass, and `known-layer-violations.json` is unchanged
  - The latest-round loop exists only in `_shared/helpers.ts`

### T3. `GET /pulls/:id/smart-diff` returns the groups

- **Covers:** R3, R4, R17, R18, R19, R20
- **Side:** backend
- **Depends on:** T1, T2
- **Risk:** low - a read without new queries
- **Files it owns:**
  - `server/src/modules/reviews/smart-diff/constants.ts` - new - `ROLE_ORDER` and `CLASSIFICATION_RULES`
  - `server/src/modules/reviews/smart-diff/types.ts` - new
  - `server/src/modules/reviews/smart-diff/ports.ts` - new
  - `server/src/modules/reviews/smart-diff/helpers.ts` - new - `classifyFile` and `buildSmartDiff`
  - `server/src/modules/reviews/smart-diff/service.ts` - new
  - `server/src/modules/reviews/wiring.ts` - new - `createSmartDiffService`
  - `server/src/modules/reviews/routes.ts` - changed - the endpoint, and its line in the header comment
  - `server/src/modules/index.ts` - changed - comment only: remove "smart-diff" from the later milestones
  - `server/README.md` - changed - the endpoint in the API map, and "smart-diff" removed from the later modules
- **Skills:** `onion-architecture` with `examples.md` ("A small module from start to finish"), `fastify-best-practices`, `zod`, `security`
- **Insights:**
  - 2026-12-21 "A regex on uploaded text with adjacent optional repeats" - paths come from the PR's author. Use the patterns from "Contracts" as they are, and don't merge them into one
  - `server/AGENTS.md`, "Gotchas" - `GET /pulls/:id` writes. The new route must only read the saved files, never refresh the PR
- **Steps:**
  1. In `constants.ts`, write `ROLE_ORDER: readonly SmartDiffRole[]` and `CLASSIFICATION_RULES: readonly { role: SmartDiffRole; patterns: readonly RegExp[] }[]` in the order of the table. Wiring appears twice on purpose: say in a comment that `package.json` comes before the tests rule, so `e2e/package.json` is wiring. Also say why the folder patterns are tied to the root: code in `src/build/` must not be hidden as boilerplate.
  2. `classifyFile` returns the role of the first rule with a matching pattern, else `core`. No `g` flag: `test()` would then keep state between calls. It must not import anything with I/O, because L08 reuses it.
  3. `buildSmartDiff`: take the latest round with `findLatestRoundReviewIds` from `_shared/helpers.ts`, and keep its findings without `dismissedAt`. Return all five groups in `ROLE_ORDER`, files sorted by path, `finding_lines` ascending without repeats, and `split_suggestion` as in R18. Leave `pseudocode_summary` out.
  4. The service loads the PR first with `workspaceId` and throws `NotFoundError('Pull request not found')` when it's missing. Only then does it read the files and reviews, which aren't scoped by workspace themselves.
  5. `wiring.ts` passes `container.reviewRepo` as `reader`. Keep `routes.ts` and `wiring.ts` at the module's top level: some layer rules check only there.
  6. The route: `IdParams`, `getContext`, one service call. No extra rate limit, because it calls neither a model nor GitHub.
- **Existing tests to run:** `pnpm exec vitest run --exclude '**/*.it.test.ts'` - passes
- **Done when:**
  - `pnpm typecheck` and `pnpm check:layers` pass, and `known-layer-violations.json` is unchanged
  - All patterns and the role order are in `smart-diff/constants.ts` only
  - Nothing in `smart-diff/` imports the container, a repository, an adapter or Fastify

### T4. The diff viewer has a slot for notes, and numbers lines correctly

- **Covers:** R10, R11, R12, R23, R34; prepares R8, R21, R24
- **Side:** UI
- **Depends on:** none
- **Risk:** medium - two pages use the viewer. The new prop is optional, so the skills page only gets the numbering fix
- **Files it owns:**
  - `client/src/components/diff-viewer/notes.ts` - new - the types and `placeNotes`
  - `client/src/components/diff-viewer/index.ts` - changed - exports the note types
  - `client/src/components/diff-viewer/helpers.ts` - changed - `parsePatch` skips the marker
  - `client/src/components/diff-viewer/DiffViewer/DiffViewer.tsx` - changed - `notes` prop, key by path
  - `client/src/components/diff-viewer/FileCard/FileCard.tsx` - changed - dot, placement, end-of-file block
  - `client/src/components/diff-viewer/CodeLine/CodeLine.tsx` - changed - note content under the line
  - `client/src/components/diff-viewer/styles.ts` - changed - the dot, and the path no longer fills the row
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`
- **Insights:**
  - 2026-12-22 "`DiffViewer` can show any two texts, but `parsePatch` only understands GitHub's patch format" - this task makes the marker part of that entry outdated
  - 2026-12-20 "Kit gaps" and `client/AGENTS.md` - existing viewer files keep their inline styles
- **Steps:**
  1. In `parsePatch`, skip a raw line that starts with `\`: add no line and change no counter. Real code lines always start with a space, `+` or `-`, so nothing else can match. The two users are `FileCard` (all patches) and, through `DiffViewer`, the skill versions modal, whose patches never contain the marker (`buildSkillBodyDiff`).
  2. Write `notes.ts` as in "Contracts". `placeNotes` uses `lineKey("RIGHT", note.line)` and the keys of the parsed lines from `keysForLine`. It keeps the given order.
  3. `DiffViewer`: use `file.path` as the key and pass `notes` on.
  4. `FileCard`: filter the notes by its path and place them. Show a red dot (`var(--crit)`) right after the path when one of them has a `mark`, with `role="img"` and `markedFileLabel` as its accessible name. Change `s.filePath` so the path keeps its ellipsis but doesn't push the dot to the right, and keep the +/- numbers and comment counter on the right.
  5. `CodeLine`: when `isContentVisible`, render each note's content under the line, keyed by its id, before the GitHub threads and with the same indent (`cs.thread`).
  6. `FileCard`: when `isContentVisible` and there are unplaced notes, render them after the lines in a block like `OutdatedComments` (`cs.outdatedWrap`, `cs.outdatedTitle`), titled `unplacedTitle`. This must also work for a file without a patch, below "no diff text".
- **Existing tests to run:** `pnpm test` - passes, `src/test/smoke.test.tsx` and `src/domains/skills/utils.test.ts` included
- **Done when:**
  - `pnpm typecheck` passes
  - Nothing in `diff-viewer/` mentions findings, reviews or severity, except in the example of a comment
  - Without `notes`, `FileCard` and `CodeLine` render no new element

### T5. The client can load, group and order the files

- **Covers:** R7, R14, R31, R32; prepares R1, R8, R9, R13
- **Side:** UI
- **Depends on:** T1
- **Risk:** low
- **Files it owns:**
  - `client/src/domains/reviews/service.ts` - new
  - `client/src/domains/reviews/queries.ts` - new
  - `client/src/domains/reviews/constants.ts` - new
  - `client/src/domains/reviews/types.ts` - new
  - `client/src/domains/reviews/utils.ts` - new
  - `client/src/domains/reviews/hooks/useDiffOrder.ts` - new
  - `client/messages/en/prReview.json` - changed - the texts below, for every later task
  - `client/docs/data-flow.md` - changed - the key, what reloads it, and `?order`
  - `client/README.md` - changed - the endpoint in the route map
- **Skills:** `frontend-architecture` with `examples.md` ("A page from start to finish"), `react-best-practices`, `next-best-practices`
- **Insights:**
  - 2026-12-14 "The Next dev server shows 'Module not found'" - import only types from `@devdigest/shared`. That's why roles and severities are `Record`s over the contract types here
  - 2026-12-14 "Finding-severity display anywhere" - `severity.ts` and `SEV` already exist. Don't add colors or a sort order for severities
- **Steps:**
  1. Write the domain as in "Contracts". Import `api` from `@/lib/api`.
  2. `getSmartDiffQueryOptions`: `enabled` only with a `prId`. As `placeholderData`, return the previous data only if the previous query's key has the same `prId`, so a new commit keeps the old groups but another PR never shows them.
  3. `groupFilesByRole`: one group per role in the response's order. Each file of `files` goes to its role in the given order. A file without a role goes to `core`.
  4. `getLatestRoundFindings` flattens the findings of reviews with `is_latest_round`. `hasCompletedReview` is true if there is such a review.
  5. `SMART_DIFF_ROLE_META` colors: core `var(--accent)`, tests `var(--ok)`, wiring `var(--warn)`, docs `var(--text-secondary)`, boilerplate `var(--text-muted)`.
  6. `useDiffOrder`: like `useConventionsTab`, with the parameter `order`. Choosing Smart order removes the parameter. Other parameters stay.
  7. Add these keys under `smartDiff`, keep the unused ones, and change `filesCount` to a plural:

     | Key | Text |
     | --- | --- |
     | `testsLabel` | Tests |
     | `docsLabel` | Docs |
     | `coreDescription` | The substance of the change — review closely |
     | `testsDescription` | Checks that the change works |
     | `wiringDescription` | Hooks the core into the app |
     | `docsDescription` | Explains the change — read if needed |
     | `boilerplateDescription` | Generated / mechanical — skim |
     | `filesCount` | {count, plural, one {# file} other {# files}} |
     | `filesWithFindings` | {count, plural, one {# file with findings} other {# files with findings}} |
     | `fileHasFindings` | Has findings |
     | `sectionTitle` | Files changed · {count, plural, one {# file} other {# files}} |
     | `orderLabel` | File order |
     | `smartOrder` | Smart order |
     | `originalOrder` | Original order |
     | `showComments` | Show comments ({count}) |
     | `hideComments` | Hide comments ({count}) |
     | `unplacedFindings` | Findings outside the lines shown |
     | `markBlocker` | blocker |
     | `markWarning` | warning |
     | `markSuggestion` | suggestion |
     | `groupsFailed` | Couldn't group the files, so they are in the original order. |
     | `findingsFailed` | Couldn't load the findings. |
     | `tryAgain` | Try again |
     | `noReview` | No completed review yet. Run a review to see findings here. |

  8. In `data-flow.md`: add the key with "no, but a new commit changes the key"; under "All active runs end", say that `pull` brings the new commit and with it new groups; add `?order` for PR details.
- **Existing tests to run:** `pnpm test` - passes
- **Done when:**
  - `pnpm typecheck` passes
  - `queries.ts` has no `"use client"`, the key is written once, and nothing in `domains/reviews/` imports another domain
  - `SMART_DIFF_ROLE_META` and `SEVERITY_MARK_KEYS` are typed as `Record`s over the contract types

### T6. Files changed shows the groups and the order switch

- **Covers:** R1, R2, R5, R6, R7, R8, R13, R14, R15, R32
- **Side:** UI
- **Depends on:** T5 to build, T3 to work in the running app
- **Risk:** medium - reworks the tab
- **Files it owns** (paths below are in `client/src/app/repos/[repoId]/pulls/[number]/`):
  - `_components/DiffTab/DiffTab.tsx` - changed - order switch, and groups or one list
  - `_components/DiffTab/_components/DiffOrderSwitch/DiffOrderSwitch.tsx`, `index.ts` - new
  - `_components/DiffTab/_components/SmartDiffGroups/SmartDiffGroups.tsx`, `index.ts` - new - loads the groups, with their loading and error states
  - `_components/DiffTab/_components/DiffGroup/DiffGroup.tsx`, `index.ts` - new - one header and its files
  - `page.tsx` - changed - passes `headSha={pr.head_sha}`
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`
- **Insights:**
  - 2026-12-26 "Showing a full-page error on `isError`" - decide by missing data: groups if there is `data`, else the error if `isError`, else the placeholder. A failed reload then keeps the groups
  - 2026-12-24 "The whole page scrolls into empty space" - `sr-only` text needs a positioned parent
- **Steps:**
  1. `DiffOrderSwitch`: two `Button`s (`kind="tertiary"`, `size="sm"`, `active`) with `aria-pressed`, in a `role="group"` labelled `orderLabel`. Import them from `@devdigest/ui`; the kit has no segmented control.
  2. `DiffTab`: read `useDiffOrder`. Keep the section label visible in every state and take its text from `sectionTitle`. Put the order switch next to the comments button, only when the PR has files.
  3. Without files, render `DiffViewer` alone, which shows today's message. In Original order, render one `DiffViewer` with `files`. In Smart order, render `SmartDiffGroups`, so the request isn't sent in Original order.
  4. `SmartDiffGroups`: `useSmartDiff`, then `groupFilesByRole`. While loading, show a few `Skeleton`s. On an error, show `groupsFailed` in a `role="alert"` paragraph with a "Try again" button, and one `DiffViewer` with all files.
  5. `DiffGroup`: a heading with a full-width `<button type="button">` inside it, with `aria-expanded`, a chevron, the role label and the file count. It starts closed for `COLLAPSED_ROLES`. An empty group is always closed, and its button is `disabled` and has no chevron. Render the group's `DiffViewer` only while open.
  6. Pass `commenting` through to every `DiffViewer`. The comments button works as today for now, with its texts moved to `showComments` and `hideComments`.
- **Existing tests to run:** `pnpm test` - passes, `page.test.tsx` included (it never opens this tab)
- **Done when:**
  - `pnpm typecheck` passes
  - No new visible text is hardcoded in the components
  - Group order and roles come from the response; no component lists the roles

### T7. Findings show in the diff

- **Covers:** R9, R10, R11, R12, R22, R23, R29, R31
- **Side:** UI
- **Depends on:** T4, T6; T2 to work in the running app
- **Risk:** medium - joins three sources
- **Files it owns** (in `client/src/app/repos/[repoId]/pulls/[number]/`):
  - `_components/DiffTab/DiffTab.tsx` - changed - builds the notes
  - `_components/DiffTab/_components/SmartDiffGroups/SmartDiffGroups.tsx` - changed - passes notes and paths on
  - `_components/DiffTab/_components/DiffGroup/DiffGroup.tsx` - changed - the counter
  - `page.tsx` - changed - passes `repoFullName`
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`, `security`
- **Insights:**
  - 2026-12-25 "Showing a link's real address next to untrusted text" - titles and explanations are written by a model that read the PR. `FindingCard` already shows their links safely, so use it unchanged and don't render that text yourself
  - 2026-12-20 "Every failed mutation already shows a toast" - add no error text for Accept and Dismiss
- **Steps:**
  1. In `DiffTab`, call `usePrReviews(prId)`. The page already loads it, so this uses the cache. Take the latest round's findings whose file is in `files`, and sort them with `sortBySeverity`.
  2. Build one note per finding: its id, path and `start_line`, and a `FindingCard` as the content with `defaultExpanded={!finding.dismissed_at}`, `repoFullName` and `headSha`. `pending` is the action's `isPending`. `onAction` calls `useFindingAction` with `prId`, which reloads the reviews.
  3. An active finding gets a `mark`: color and icon from `SEV`, label from `SEVERITY_MARK_KEYS`. A dismissed one gets `null`.
  4. Pass the notes to the `DiffViewer` in every mode, also in Original order and after a failed smart-diff request. `isContentVisible` is `true` until T9.
  5. `DiffGroup`: count its files that are in `getPathsWithActiveFindings`. Above zero, show a red dot and the number before the file count, also while closed. Hide the bare number from screen readers and give them `filesWithFindings`.
  6. Check that no other refresh is needed: `useOnRunsEnded` in `page.tsx` reloads the reviews and the PR.
- **Existing tests to run:** `pnpm test` - passes, `FindingCard.test.tsx` and `FindingsPanel.test.tsx` included
- **Done when:**
  - `pnpm typecheck` passes
  - `FindingCard`, `FindingsPanel` and `FindingsTab` are unchanged
  - Dots, counters and cards all come from the one `usePrReviews` result; no component reads `finding_lines`

### T8. Lines with findings have a bar and a label

- **Covers:** R21
- **Side:** UI
- **Depends on:** T4 to build, T7 to be visible
- **Risk:** low
- **Files it owns:**
  - `client/src/components/diff-viewer/CodeLine/CodeLine.tsx` - changed
  - `client/src/components/diff-viewer/styles.ts` - changed
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`
- **Insights:** none
- **Steps:**
  1. The line's mark is the first non-null `mark` among its notes. Show it whether or not `isContentVisible`.
  2. Draw a 3px bar in the mark's color at the left edge of the code row, not beside the cards below it. Place it so that lines keep their width and the "+" button still works.
  3. Draw the label at the right of the row: icon and text in the mark's color. It must not wrap or be covered by long code.
- **Existing tests to run:** `pnpm test` - passes
- **Done when:**
  - `pnpm typecheck` passes
  - A line without a mark renders the same elements as before the task
  - The severity names don't appear in `diff-viewer/`

### T9. One switch for comments and findings, and a message when findings fail to load

- **Covers:** R24, R25
- **Side:** UI
- **Depends on:** T7
- **Risk:** low - GitHub comments now start visible, on purpose
- **Files it owns:**
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/DiffTab.tsx` - changed
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`
- **Insights:** 2026-12-26 "Showing a full-page error on `isError`" - show the message only when there are no reviews in the cache, so a failed reload keeps the findings
- **Steps:**
  1. Start the switch on. Use its value for `commenting.showComments` and `notes.isContentVisible`. Correct the comment that says comments start hidden. Posting a comment still turns it on.
  2. Its number is the GitHub comments plus the finding cards, dismissed ones included. Show the button when the number is above zero.
  3. When the reviews request failed and there is no data, show `findingsFailed` in a `role="alert"` paragraph with "Try again" (`refetch`) above the files. The groups and files stay.
- **Existing tests to run:** `pnpm test` - passes
- **Done when:**
  - `pnpm typecheck` passes
  - One state value controls both kinds of content

### T10. A line before the first review, and full group headers

- **Covers:** R30, R33
- **Side:** UI
- **Depends on:** T9
- **Risk:** low - P3, can be dropped
- **Files it owns** (in `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/`):
  - `DiffTab.tsx` - changed - the line
  - `_components/DiffGroup/DiffGroup.tsx` - changed - square and description
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`
- **Insights:** none
- **Steps:**
  1. Show `noReview` as one muted line above the files when the reviews are loaded and `hasCompletedReview` is false. Show nothing while they load, and only the T9 message when they failed. Don't show it for a PR without files.
  2. In `DiffGroup`, add a small square in the role's color, hidden from screen readers, and the role's description after the label. On a narrow screen the description is cut with an ellipsis first, never the label or the counters.
- **Existing tests to run:** `pnpm test` - passes
- **Done when:**
  - `pnpm typecheck` passes
  - Colors and texts come from `SMART_DIFF_ROLE_META`

### T11. The group header stays visible while scrolling

- **Covers:** R28
- **Side:** UI
- **Depends on:** T10, or T9 if T10 is dropped
- **Risk:** medium - depends on the measured height of the PR header. P3, the first one to drop: nothing depends on it
- **Files it owns:**
  - `client/src/lib/hooks/useElementHeight.ts` - new - a generic hook that returns a ref callback and the element's height
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/PrDetailHeader/PrDetailHeader.tsx` - changed - takes a `ref` for its root
  - `client/src/app/repos/[repoId]/pulls/[number]/page.tsx` - changed - measures and passes `stickyTop`
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/DiffTab.tsx` - changed - passes it on
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/_components/SmartDiffGroups/SmartDiffGroups.tsx` - changed - passes it on
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/_components/DiffGroup/DiffGroup.tsx` - changed - the sticky header
- **Skills:** `frontend-architecture`, `react-best-practices`, `next-best-practices`
- **Insights:** none
- **Steps:**
  1. `useElementHeight`: a stable ref callback that starts a `ResizeObserver` and disconnects it in the callback's cleanup (React 19). Round the height down, so no gap shows. jsdom needs no guard: `client/src/test/setup.ts` stubs `ResizeObserver`.
  2. Measure the root of `PrDetailHeader`, which is itself sticky and changes height with its wrapped title row and the "already merged" banner. Don't wrap it in another element: it would stop being sticky.
  3. Make `DiffGroup`'s header `sticky`, with `top` set inline to the measured height, a solid background and a `z-index` between the "+" button (1) and the PR header (5). It must be a direct child of the group's own element, so the next group's header pushes it away.
- **Existing tests to run:** `pnpm test` - passes
- **Done when:**
  - `pnpm typecheck` passes
  - No fixed pixel value stands for the header's height
  - No element between `<main>` and the group header has `overflow` set

## Order

Only the order of the tasks. The steps, stops and reviews around them are in `.claude/agents/README.md`, "Steps".

1. T1, alone
2. T2, T4 and T5, in parallel
3. T3 and T6, in parallel
4. T7, alone. P1 is complete here
5. T8 and T9, in parallel. P2 is complete here
6. T10, alone
7. T11, alone

- **Migration:** None

## Final checks

- `cd server && pnpm typecheck && pnpm check:layers && pnpm test` (needs Docker)
- `cd reviewer-core && npm run typecheck && npm test`
- `cd client && pnpm typecheck && pnpm test`
- `./scripts/e2e.sh`
- `git diff main -- server/src/vendor/shared/contracts client/src/vendor/shared/contracts` - the same edits in both copies
- In the running app, on a PR with a lock file, a logic file, a test and a config file:
  - **Open Files changed:** five groups in order with their counts. Docs and boilerplate are closed. The lock file is in boilerplate.
  - **`GET /pulls/<id>/smart-diff`:** 200 with five groups. The API log shows no model or GitHub call for it. A random uuid returns 404, `abc` returns 422.
  - **Before the first review:** the "No completed review yet" line, and no counters.
  - **Run a review and stay on Files changed:** without a reload, counters, dots, cards, bars and labels appear.
  - **Dismiss the only finding of a file:** the card stays muted; the dot, counter, bar and label go. Accept keeps them.
  - **The comments switch:** hides cards and comments only.
  - **Original order and back:** GitHub's order without headers. `?order=original` survives a reload and a tab switch.
  - **Stop the API's answer for `/smart-diff`** (block the request in the browser's dev tools): the files show in original order with "Try again".
  - **Scroll a long group:** its header stays under the PR header, also on a narrow window (T11).
  - **`/skills/<id>?tab=versions`:** a version diff looks as before.
- **Docs made wrong by this change:** `server/specs/pr-list.md` (T2), `server/README.md` (T3), `client/docs/data-flow.md` and `client/README.md` (T5)
- **For `doc-writer`:** a new `docs/specs/smart-diff.md` (R26): roles and their order, what counts as an active finding, the difference from the PR list, findings from an older commit or a removed file, the comments switch, and that the UI doesn't read `finding_lines`. Also its line under "Use when" in the root `AGENTS.md`

## For the test writer

**Server**

- `server/test/smart-diff-helpers.test.ts` - new
  - `classifyFile`, as a "path → role" table:

    | Path | Role |
    | --- | --- |
    | `src/__tests__/__snapshots__/x.snap` | boilerplate |
    | `.claude/skills/security/SKILL.md` | wiring |
    | `e2e/README.md` | tests |
    | `package.json`, `server/package.json`, `e2e/package.json` | wiring |
    | `dist/package.json` | boilerplate |
    | `package-lock.json`, `client/pnpm-lock.yaml`, `yarn.lock` | boilerplate |
    | `src/api.generated.ts`, `public/app.min.js` | boilerplate |
    | `src/a.test.ts`, `src/a.it.test.ts`, `src/a.spec.jsx`, `server/test/helpers/pg.ts` | tests |
    | `src/index.ts`, `vitest.config.ts`, `tsconfig.build.json`, `server/.env.example`, `.github/workflows/ci.yml` | wiring |
    | `README.md`, `docs/diagram.png`, `LICENSE` | docs |
    | `src/config.ts`, `src/build/plan.ts`, `src/modules/docs/service.ts`, `src/index.tsx` | core |

  - `buildSmartDiff`: five groups in order also without files; files sorted by path; `finding_lines` sorted and unique; dismissed, older-review and summary findings left out; accepted ones kept; `total_lines` summed
- `server/test/smart-diff-service.test.ts` - new - with a fake reader: a missing PR throws `NotFoundError` and reads no files
- `server/test/routes-smoke.test.ts` - changed - `GET /pulls/abc/smart-diff` returns 422
- `server/test/pulls-helpers.test.ts` - unchanged; add `server/test/shared-helpers.test.ts` - new - `findLatestRoundReviewIds` ignores summaries, also when a summary is an agent's newest row
- `server/test/reviews.it.test.ts` - changed
  - Two agents, one with a re-run: only the newest review of each has `is_latest_round: true`
  - `GET /pulls/:id/smart-diff` passes `SmartDiffResponse.parse` before and after a review; dismissing a finding removes its line; a PR of another workspace returns 404
- `server/test/contracts.test.ts` - changed - `SmartDiff` accepts all five roles and refuses an unknown one

**Client**

- `client/src/components/diff-viewer/helpers.test.ts` - new - `parsePatch`: a marker between a deleted and an added line isn't in the result, and the numbers after it are right; a code line that starts with a backslash stays
- `client/src/components/diff-viewer/notes.test.ts` - new - `placeNotes`: added line, context line, missing line, no patch, and two notes on one line in the given order
- `client/src/components/diff-viewer/DiffViewer/DiffViewer.test.tsx` - new - dot only with a mark; content under its line; end-of-file block, also without a patch; hidden content keeps dot, bar and label; the first mark decides the label; no notes, no new elements
- `client/src/domains/reviews/utils.test.ts` - new - every function in `utils.ts`; a file without a role goes to core; files keep the PR's order
- `client/src/domains/reviews/queries.test.tsx` - new - a new `headSha` keeps the old groups until the answer; another PR doesn't show them
- `client/src/app/repos/[repoId]/pulls/[number]/_components/DiffTab/DiffTab.test.tsx` - new
  - Five headers with counts; docs and boilerplate closed; an empty group is disabled; the lock file shows after opening boilerplate
  - The counter counts files, not findings, and also shows on a closed group
  - Dismissing removes the dot and counter but keeps the card; a failed save changes nothing; accepting keeps them
  - Original order: no headers, GitHub's order, cards still there; an unknown `?order` is Smart order
  - Smart-diff loading, failed and retried; reviews failed; a PR without files
  - The switch: starts on, counts both kinds, hides both, and also appears without GitHub comments
  - The "No completed review yet" line: before, while loading, and after a review without findings
- `client/src/app/repos/[repoId]/pulls/[number]/page.test.tsx` - changed - with Files changed open, cards appear after the last run ends. Its `next/navigation` mock needs `usePathname`, and its default answer `[]` isn't a valid smart-diff
- `client/src/lib/hooks/useElementHeight.test.tsx` - new, only with T11 - reports a new height and disconnects on unmount

**e2e**

- `e2e/specs/05-pr-diff.flow.json` - changed - also wait for a group label, such as "Boilerplate", and for the finding title "Hardcoded Stripe secret key in commit" on `src/config.ts`. The existing steps still pass, because `src/config.ts` is core

## For the reviewers

- **Architecture:**
  - The latest-round rule exists once, in `_shared/helpers.ts`
  - `smart-diff/` depends only on its port; `routes.ts` reaches it only through `wiring.ts`
  - `diff-viewer/` knows nothing about findings
  - Both contract copies have the same edits
- **Security:**
  - The new route checks the PR's workspace before it reads files and reviews
  - Paths from the PR author go through the patterns: no slow backtracking
  - Model-written text appears only through `FindingCard`

## Risks and open questions

- **Findings from an older commit can sit under the wrong line** - accepted by the user, described in the spec.
- **`page.tsx`, `DiffTab.tsx` and `DiffGroup.tsx` belong to several tasks** - those tasks run one after another, in the order above.
- **T6 can finish before T3** - it only needs the contract to build. Check both together in the app after step 3.
- **The server's diff parser also counts the "No newline" marker** (`server/src/adapters/git/diff-parser.ts:70`) - after a marker, the engine's list of valid lines is one too high for the rest of that hunk. It's a separate problem in the review itself, so it's left alone here.
- **`plan-verifier` runs before the spec and the PR description exist** - R16, R26 and R27 can't be met at that point, so tell it that they belong to later steps.
