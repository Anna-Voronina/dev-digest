# Client refactoring backlog

Fixes the bugs found in the client and moves it to the structure in the `frontend-architecture` skill (`.claude/skills/frontend-architecture/SKILL.md`). Delete this file when everything is done.

How to use it:

- Work in order, in small PRs. Tick an item when its PR is merged.
- Keep bug fixes, moves and restyling in separate PRs. A move changes no behavior and no styling.
- Before moving code that has no test, cover what it does today.
- The bugs were found by reading the code on 2026-12-20, not by running the app. Start each fix with a failing test, and drop the item if it can't be reproduced.
- After a move, update the "Existing code" table in the skill, `client/AGENTS.md`, `client/README.md` and `docs/data-flow.md`.

Paths are relative to `client/src/`. `[number]/` means `app/repos/[repoId]/pulls/[number]/_components/`.

## 1. Bugs

- [ ] **Finding shortcuts fire too often** (`[number]/FindingsPanel`). Every open review run listens on `window`, so one `a` or `d` acts on a finding in each of them. `Cmd+A` also accepts a finding, and so does `g` then `a` (go to Agents). Ignore keys with modifiers and during a `g` sequence, and let only one panel react.
- [ ] **Saving an agent can undo its on/off switch** (`ConfigTab`). The switch in the left list doesn't update the open form, so saving sends the old value.
- [ ] **Deleting the open agent leaves an error page** (`AgentCard`, `app/agents/[id]/page.tsx`). Go back to `/agents`.
- [ ] **Retry on the PR page can request `/pulls/null`** (`pulls/[number]/page.tsx`). If the PR list failed to load, retry the list.
- [ ] **The trace drawer never streams a live run** (`pulls/[number]/page.tsx`). The page doesn't pass `running` to `RunTraceDrawer`.
- [ ] **A failed comment shows two toasts** (`[number]/DiffTab`). The global mutation handler already shows one.
- [ ] **Failed requests are left uncaught** (`RunReviewDropdown`, `CreateAgentModal`). Both await `mutateAsync` without a `catch`.
- [ ] **`onDone` can run more than once per run** (`[number]/RunStatus`). Its effect runs again whenever the callback changes.
- [ ] **An agent search with no match says "No agents yet"** (`AgentsListView`).
- [ ] **The "comment" verdict has two colors**: `--warn` in `ReviewRunAccordion`, `--info` in `VerdictBanner`.
- [ ] **A failed repo list looks like an empty one** (`app/page.tsx`). When the request fails, for example because the API can't be reached, the home page says "No repositories yet". Show an error with a retry instead.
- [ ] **Requests wait while the browser is offline** (`lib/providers.tsx`). React Query pauses every query and mutation without a network, although the API is local. `networkMode: "always"` as a default would fix it for the whole app (25 queries, 27 mutations today). "Rebuild index" already has the setting. To decide first:
  - Adding a repository offline would save it, but its clone fails and no page says why. Today the request waits for the network.
  - A review would be sent at once and fail, instead of starting later by itself.
  - Open pages would no longer reload old data when the network is back, unless `refetchOnReconnect: true` is also set.
- [ ] **Invisible characters in file and folder names have no mark** (`BreakablePath` in the kit, the label in `[number]/RunTraceDrawer/_components/TraceBody/TraceBody.tsx`, `escapePathForLog` in the server). The path is part of the prompt, but only "Raw" marks such characters, and only in a document's text. Left for now, decided on 2026-12-30.
- [ ] **A failed reload of the documents shows no message** (`app/repos/[repoId]/context/_components/DocumentsView`, `app/_components/ContextTab`). If the list can't be loaded again after a re-sync that worked, the page and the tabs keep the old list and commit, so it looks as if nothing changed. Keep the list, and show an error line with a retry. Left for now, decided on 2026-12-30.
- [ ] **The shown document can switch by itself** (`domains/project-context/hooks/useSelectedDocument.ts`). If `?doc=` names a document that isn't in the list, the first one is shown, and a reload that brings the named one back replaces it. An open "Attach to…" dialog then closes and loses its choices. A fix changes AC-18 and AC-23 of `specs/2026-12-29-project-context.md`. Left for now, decided on 2026-12-30.
- [ ] **Links to GitHub can stay on the wrong branch** (`domains/project-context/queries.ts`). After the first answer for a cloned repository, the repository list is reloaded once. If that fails, "Edit on GitHub" and relative links keep `main` until something else reloads it. The same happens if the first request for that list is still running when the documents arrive and was sent before the clone was finished: the reload joins it instead of asking again. Try again until it worked, and don't join an older request. Left for now, decided on 2026-12-30.
- [ ] **A click on another page can be lost** (`domains/project-context/hooks/useSelectedDocument.ts`). The hook writes the first document into `?doc=` by itself. If the user clicks another link just before the documents arrive, Next.js drops that navigation. A fix changes AC-18 of `specs/2026-12-29-project-context.md`. Found by reading the code, not reproduced. Left for now, decided on 2026-12-30.
- [ ] **The error of a failed save can be out of view in "Attach the document"** (`app/repos/[repoId]/context/_components/DocumentsView/_components/AttachDialog`). The alert is at the top of the scrolling content, so in a long dialog it can be out of view next to the Save button in the footer. Scroll it into view, or show it in the footer. Left for now, decided on 2026-12-30.
- [ ] **"Discard" can show an outdated list after a refused save** (`domains/project-context/mutations.ts`, `useSaveAttachments`). The attachments are loaded again only after a save that worked. If another window changed the list and the save is refused, "Discard" on the Context tab returns to the list from before that change. Load them again after a failed save too, and check that the unsaved changes and the error stay. Left for now, decided on 2026-12-30.
- [ ] Without a network, "Generate intent" stays on its loading state forever: the mutation in `domains/intent/mutations.ts` waits for the network, although the API runs on the same computer. Give it `networkMode: "always"`, like `useResyncRepoIntel` in `lib/hooks/repo-intel.ts`.
- [ ] **The outdated note of the intent or the brief can be missing** (`pulls/[number]/page.tsx`, `[number]/IntentCard`, `domains/intent/`). Found by reading the code, not reproduced. Left for now, decided on 2026-12-31.
  - The intent is compared with the saved PR, but it is often loaded before `GET /pulls/:id` has saved a new commit: when a review ends, after the intent is generated, when the user comes back to a cached page, and when the network returns. The Intent card then shows no note until the next reload. Reload the intent when the title, description or newest commit on the page changes, as `usePrBrief` does. The order in `onRequestEnded` in `page.tsx` is then no longer needed.
  - After a failed intent generation, only the intent is reloaded, although the server may have saved a new commit. The PR and the note of the brief stay old. Reload `pull` too, silently.
- [ ] **"File not in this PR's diff" can stay under an item whose file is there** (`[number]/PrOverview`). This happens when the user clicks the item after a new brief arrived, but before the new list of files did. A second click opens the file. Show the message only while the file isn't in the list. Found by reading the code, not reproduced. Left for now, decided on 2026-12-31.

## 2. Safety net

- [ ] Add ESLint (none is installed; ask before adding packages):
  - import rules that match the skill's arrows
  - hook rules
  - no logic files in `app/`
- [ ] Add `error.tsx`, `global-error.tsx` and `not-found.tsx`. There are none.
- [ ] Add tests for what later steps move and nothing covers: the PR list and PR detail pages, `AddRepoView`, `CreateAgentModal`, `DiffTab`, the diff and comment helpers.
- [ ] Use `@testing-library/user-event` in new tests (ask before adding it). Eight test files use `fireEvent`; change them when you touch them.
- [ ] Pass the providers through the `wrapper` option in `test/render.tsx`, so `rerender` works (see `client/INSIGHTS.md`).

## 3. Structure

One domain per PR, in this order:

- [ ] **`settings`**: settings, secrets status and connection test from `lib/hooks/core.ts`; `feature-models.ts`.
- [ ] **`agents`**: `lib/hooks/agents.ts`, provider models included.
- [ ] **`repos`**: the repo hooks from `lib/hooks/core.ts`.
- [ ] **`pulls`**: the PR hooks from `lib/hooks/core.ts` and the PR comment hooks from `lib/hooks/reviews.ts`.
- [ ] **`reviews`**: the rest of `lib/hooks/reviews.ts` (runs, findings, live log) and `lib/hooks/trace.ts`.

For each domain:

- Split the hooks into `service.ts`, `queries.ts` and `mutations.ts`, with `queryOptions` and each key written once. `pulls/[number]/page.tsx` retypes two keys today.
- Move its `constants.ts` and `helpers.ts` files out of `app/` (14 and 6 in total).
- Move rules out of its components:
  - `pulls`: filtering and sorting, size, diff parsing, comment threads.
  - `reviews`: `outcomeOf`, the timeline merge, blocker counts, visible findings.

Three hooks need a callback, because a domain can't reach another domain or show toasts:

- `useRefreshRepo` refreshes the PR list.
- `useTestConnection` refreshes the agent models.
- `useRunEvents` shows error toasts. Its `EventSource` goes in `service.ts`, the hook in `queries.ts`.

Then the rest:

- [ ] Sort `lib/`:
  - `api.ts` → `lib/api-client.ts`
  - `format-cost.ts`, `severity.ts`, `github-urls.ts`, `model-label.ts` → `domains/shared/`
  - `providers.tsx`, `theme.tsx`, `toast.tsx`, `repo-context.tsx` → `providers/`
  - `QueryClient` settings → `lib/query-client.ts`. They show toasts, so pass the error handler in.
  - `types.ts` → delete, and import contract types from `@devdigest/shared`. Its `PrRowView` isn't used: ask first, it may be scaffolding.
- [ ] Move `findings-summary`, `run-cost-badge`, `repo-not-found` and `diff-viewer` to the `pulls` route. Check first that no other route uses them by then.
- [ ] Move `app-shell` and `page-shell` to `components/layout/`.
- [ ] Make all seven `page.tsx` files thin server pages, each with its own `metadata` title. The home, agent, PR list and PR detail pages hold their whole view today.
- [ ] Replace the single `<Suspense fallback={null}>` in `app/layout.tsx` with one around each view that reads search params, so pages aren't blank until JavaScript loads.

## 4. Components and state

- [ ] Merge duplicates:
  - `PROVIDER_OPTIONS` (2 copies)
  - `formatWhen` (2), and the line range format (3)
  - event to log line mapping (2)
  - severity colors (2 `SEV_COLOR` copies; use `SEV`)
  - verdict and PR status colors
  - the "copied" state (3) and the delete button (2)
- [ ] Type the maps with the contract: `STATUS_META` as `Record<PrStatus, ...>`, `VERDICT_COLOR` as `Record<Verdict, ...>`.
- [ ] Replace the effects that reset state: `ConfigTab` (use `key={agent.id}`) and `FindingsPanel`.
- [ ] Remove `useCallback` wrappers that only pass a call through (`FindingsTab`, `PrDetailHeader`). Nothing uses `React.memo`.
- [ ] Split `RunHistory` (241 lines) into a run row and a commit row.
- [ ] Reduce the 13 props of `FindingsTab`, and type its `cancelMutation` without `any`.
- [ ] Small fixes: make `highlightLine` in `PromptModalBody` a component, and use the `ref` prop instead of `forwardRef` in `FindingsPopover`.

## 5. Forms and accessibility

- [ ] `FormField`: link the label to its input, and add an `error` prop.
- [ ] Set `type="button"` on the kit's buttons before using real `<form>` elements.
- [ ] Add Zod schemas and field errors. Start with "Edit agent", which marks the name as required but lets an empty one through. Then create agent, add repository and comments.
- [ ] Make clickable `div`s work with the keyboard, and use links for navigation: `PRRow`, `AgentCard`, `FindingCard`, `FileCard`, `TraceSection`, `PromptBlock`, `ToolCallRow`, the delete icon in `RunHistory`, the reveal icon in `SettingsApiKeys`.
- [ ] `ReviewRunAccordion`: take the delete button out of the clickable header. Pressing Enter on it also toggles the accordion.
- [ ] `Drawer`: close on Escape, keep focus inside, and give the dialog a name.
- [ ] `Modal`: close on Escape in the form dialogs too, without losing typed text.
- [ ] The refresh button of the PR Brief card gets disabled while a brief is generated, so it loses the keyboard focus (`[number]/PrOverview/_components/PrBriefCard`). Keep it focusable with `aria-disabled` and ignore the click. Left for now, decided on 2026-12-31.

## 6. Tailwind and the UI kit

- [ ] Add the tokens missing from `@theme`: `stale`, `pending`, `failed`, the code diff colors and the shadows.
- [ ] Add `cn()` to `lib/utils.ts` and agree on how to write conditional classes.
- [ ] Migrate the kit (207 inline styles). Replace the hover state in 9 components with `hover:` classes.
- [ ] Migrate the app (332 inline styles in 50 files), one route per PR. Delete the 25 `styles.ts` files as they empty. Compare each page before and after, in both themes.
- [ ] Move the kit to `components/ui/`, and `showcase` with it. These parts know about the product and go elsewhere:
  - app shell parts and `nav.ts` → `components/layout/`
  - severity and category tokens and badges → `app/_components/` or `domains/shared/`
- [ ] The kit's README describes a `/showcase` route that doesn't exist: add the route or correct the README.
- [ ] Give the kit's `Tabs` tab roles (`role="tablist"`, `role="tab"` with `aria-selected`) and arrow-key movement: screen readers now hear plain buttons on the agent and skill editors, the PR detail header, the run trace drawer and the Conventions tabs.
- [ ] **Yellow and green text is hard to read in the light theme:** on `--bg-elevated`, `--warn` has a contrast of 3.2 and `--ok` of 3.8, below the 4.5 that small text needs. Give both a darker text color for the light theme, as `--accent-text` has, and use it where they color text, such as `IntentContent`, `FileNotInDiff` and `BriefGaps`.
- [ ] `[number]/CollapsibleBlock` is shared by the Blast Radius and PR Brief cards, but takes its header classes from `BLAST_HEADER_CLASSES` in `domains/blast/constants.ts`, which `BlastSymbolRow` uses too. Give the constant a neutral name and place. Left for now, decided on 2026-12-31.

## 7. Contracts, text and names

- [ ] Make runtime imports from `@devdigest/shared` work in the Next.js build (see `client/INSIGHTS.md`). Then:
  - parse responses with the shared schemas, starting with run events
  - delete the copied `feature-models.ts`
- [ ] Replace the kit's own `Severity` and `Category` with the contract types. The kit adds `INFO`, so decide what happens to it.
- [ ] Move hard-coded text to the message files (at least nine files, plus the sidebar labels in `nav.ts`).
- [ ] Move the skill form's texts (`form.*` and `editor.*` in `messages/en/skills.json`) to `common.json`: the Skills pages and the Conventions "Create skill" modal both use them, through `app/_components/SkillFormFields` and `SkillBodyEditor`.
- [ ] Apply the skill's naming rules, then enforce them with the typescript-eslint `naming-convention` rule.
- [ ] Use `@/` instead of `../../../` (38 imports), named exports, no `export *`, and stable keys in lists that can change.

## Not planned

- Unused scaffolding stays until a milestone uses it or you decide to remove it: `MermaidDiagram`, the charts, `FeaturePlaceholder`.
- No server-side data loading, state library or Next.js 16 upgrade.
