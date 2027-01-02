# Smart Diff

Show a PR's changed files grouped by role on the Files changed tab, with the review's findings under their lines of code.

## Roles

A file's role depends only on its path. The groups always show in this order:

| Group | Role | At first |
|---|---|---|
| Core logic | `core` | open |
| Tests | `tests` | open |
| Wiring | `wiring` | open |
| Docs | `docs` | closed |
| Boilerplate | `boilerplate` | closed |

The rules are checked in the order below, which differs from the order of the groups. The first match wins. A pattern matches in any folder unless it says "root", and matching is case-sensitive.

| Order | Role | Paths |
|---|---|---|
| 1 | boilerplate | lock files (`*.lock`, `pnpm-lock.yaml`, `package-lock.json`), root `dist/` and `build/`, `__snapshots__/`, `*.snap`, `*.generated.*`, `*.min.js` |
| 2 | wiring | files named exactly `package.json` |
| 3 | tests | `*.test.*` and `*.spec.*` ending in `js`, `jsx`, `ts` or `tsx`, `test/`, `tests/`, `__tests__/`, root `e2e/` |
| 4 | wiring | `index.ts`, `index.js`, `*.config.*`, `tsconfig*.json`, `.eslintrc*`, `.env*`, `docker-compose*.yml`, root `.github/` and `.claude/` |
| 5 | docs | `*.md`, root `docs/`, `LICENSE`, and `README` or `CHANGELOG` with no ending or with `.txt`, `.rst` or `.adoc` |
| - | core | everything else |

- `dist/`, `build/` and `docs/` match only at the root, so that code such as `src/build/` or `src/modules/docs/` isn't hidden.
- `README` and `CHANGELOG` take only those endings, so that code such as `README-helper.ts` isn't hidden.

### The role doesn't decide what a review skips

The PR's author chooses the file paths. Code in the root `docs/`, `dist/` or `build/` folders, snapshots, generated and minified files and lock files start in a closed group on purpose. So anything else that uses these roles, such as a step that chooses what the AI review reads, must not skip a file because of its role alone.

## Groups on the page

- Above the groups, one line shows the PR's number of files and its added and deleted lines, in both orders.
- All five headers show, also with "0 files". An empty group can't be opened: its arrow is faded and its buttons are disabled.
- A header has the group's name, a short description and its number of files. It stays under the PR header while its group scrolls by.
- A group starts open or closed as in the table above, also when it has findings.
- Files keep the PR's order inside a group. A file without a role goes to Core logic, so it is never hidden.
- A file starts open if it has 200 changed lines or fewer.
- **Exception:** a jump from the PR Brief opens the file's group and the file, even if they'd start closed. See [Jump to Files changed](2026-12-30-pr-brief.md#jump-to-files-changed) in the PR Brief spec.
- A button at the end of the header closes all files of the group if at least one is open. Otherwise it opens them all, also long ones. In a closed group it opens the group and all its files.
- Files stay as they were after closing and opening their group.
- A PR without files shows the "no changed files" message, without groups or an order switch.

## Order of the files

- **Smart order** (the groups) is the default, also for an unknown `?order` value.
- **Original order** (`?order=original`) is one list in the PR's order, without group headers. Dots, line marks and cards stay.
- The title above the files is "Reviewer-ordered diff" in Smart order. In Original order, and for a PR without files, it is "Files changed".

## Findings

### Which findings show and count

- The tab shows the findings of each agent's newest review, as the [PR list](../server/specs/pr-list.md#columns) picks them.
- A finding is active if it isn't dismissed. Accepted findings are active.
- A file with an active finding has a red dot next to its path.
- A group header has a red dot and the number of its files with active findings, not the number of findings. With none, it has neither.
- A dismissed finding keeps its card, muted. The card starts collapsed. It gives no dot, count, line bar or label.
- Accepting a dismissed finding makes it active again.

The PR list differs: its FINDINGS column and popover also include dismissed findings.

### Where they show

- A card is under the finding's first line, in the new version of the file. A finding over several lines is marked on its first line only.
- Cards on one line are stacked, the most severe first.
- A line with an active finding has a colored bar and a label: blocker, warning or suggestion. The most severe active finding decides.
- If the first line isn't in the patch, or the file has no patch, the card goes to the end of the file under "Findings outside the lines shown". These are sorted by severity.
- A card is open unless dismissed, can be collapsed from its header, and has Accept and Dismiss. A change shows without a page reload.
- When all runs end, dots, counts and cards update without a page reload.
- Before the first completed review, one line says "No completed review yet. Run a review to see findings here."

## The comments switch

- One button hides or shows the GitHub comments and the finding cards, including both blocks at the end of a file. Its number counts both, dismissed findings included.
- Dots, counts, line bars and labels stay when it's off.
- It shows if there is at least one comment or finding card.
- It starts on. It keeps its state when the order changes, and is on again after leaving the tab. Posting a comment also turns it on.
- An unsent comment or reply stays when the order changes, a group or file is closed, or the groups are loaded again. It is lost after leaving the tab.

## Loading and errors

- While the groups load, a placeholder shows in their place.
- If the groups can't be loaded, the files show as one list in the PR's order, with a message and "Try again".
- If the findings can't be loaded, a message with "Try again" says so, and files and groups still work.
- If a later reload fails, the groups or findings already shown stay. The exception is a new commit or list of files whose groups can't be loaded: the message and the plain list replace the old groups.

## API

`GET /pulls/:id/smart-diff` works from the saved files and reviews, without a model or GitHub call, so it also works before the first review.

| Result | When |
|---|---|
| 200 | the answer below |
| 404 | the PR is unknown or belongs to another workspace |
| 422 | the id isn't a UUID |

- `groups` always has all five roles in the order of the groups, with files sorted by path. A PR without saved files gets five empty groups.
- Each file has its additions, deletions and `finding_lines`: the first lines of its active findings, sorted and without repeats.
- `split_suggestion` has `too_big: false`, the total of added and deleted lines and no splits.

The page takes only the roles from this answer. Files come from the PR details and findings from `GET /pulls/:id/reviews`, so it doesn't read `finding_lines`. The groups reload when the PR's newest commit or its list of files changes, and the old ones stay until the new ones arrive.

## Known limits

- **Findings can come from an older commit.** A card can then sit under a wrong line, or at the end of the file.
- **A finding in a file that isn't among the PR's loaded files isn't shown on this tab.** It is still on the [Agent runs tab](../client/specs/agent-runs-tab.md).
- **The totals above the files come from GitHub,** so they can differ from the groups' total. The app loads at most 100 files of a PR.

## Code and tests

- Server, in `server/src/modules/`: the rules (`CLASSIFICATION_RULES`) in `_shared/constants.ts`, `classifyFile` in `_shared/helpers.ts`, the grouping and the order of the groups in `reviews/smart-diff/`
- Client: `client/src/domains/reviews/`, `DiffTab` in `client/src/app/repos/[repoId]/pulls/[number]/_components/`, and `client/src/components/diff-viewer/`
- `server/test/smart-diff-helpers.test.ts`, `server/test/smart-diff-service.test.ts`, `DiffTab.test.tsx`
