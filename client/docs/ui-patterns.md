# UI patterns

Which UI element the app uses in which situation, and where to copy it from. Read it before you design or build a page or a card. For the kit's components, see [`../src/vendor/ui/README.md`](../src/vendor/ui/README.md).

Paths are relative to `client/src/`. `pr/` means `app/repos/[repoId]/pulls/[number]/_components/`, and `blast/` means `pr/BlastRadiusCard/_components/`.

## Rules for new code

Older screens handle these in different ways, and stay as they are. New code follows one:

- **Reuse, don't duplicate:** "copy" means the pattern, not the file. When a second card needs a component from `blast/`, move it to the nearest common `_components/` folder and make its texts and names general.
- **A button while it works:** disabled, with a label that says what is happening, such as "Saving…". The exception is a button that must keep keyboard focus, see "Loading and progress".
- **A reload fails, but older data is there:** keep showing the data. Show the error in its place only when there is none, so check for missing data, not only `isError`.
- **A card doesn't load:** one line with a retry button, as in `pr/BlastRadiusCard`, not the large `ErrorState` that `pr/IntentCard` still has.
- **Confirming a delete:** a dialog like `app/skills/_components/DeleteSkillModal`, not `window.confirm`.
- **A warning the reader must not miss:** `Alert`, not a box of its own.

## Loading and progress

- **Content that hasn't loaded yet:** `Skeleton` blocks in the place of the content. Copy a list from `app/repos/[repoId]/conventions/_components/ConventionsView`, a card from `pr/IntentCard`.
- **An action the user started**, such as save or generate: no skeleton, and the content stays on screen.
- **Submit buttons of dialogs and editors** (save, create, delete, import): disabled, and the label says what is happening, such as "Saving…". Copy `app/skills/_components/DeleteSkillModal`.
- **A retry or rebuild button that must keep keyboard focus:** `LoadingButton` from `@devdigest/ui`. It spins and uses `aria-disabled`, because the kit's `loading` disables the button. `app/repos/[repoId]/conventions/_components/ConventionCard` uses `aria-disabled` for the same reason.
- **A button that mustn't change width while it works:** both labels in one grid cell, the hidden one `invisible` and `aria-hidden`. Copy `app/_components/ResyncButton`.
- **Telling screen readers that a long action started:** a `role="status"` element that is always rendered and gets its text when the action starts. Copy `pr/IntentCard` or `blast/IndexedCommit`.

## Nothing to show

| Situation | Use | Copy from |
|---|---|---|
| A whole page, tab or list has no data | `EmptyState`, with `cta` if the user can add something | `app/repos/[repoId]/conventions/_components/ConventionsView` |
| A `Card` that keeps its title has no content | `CardEmptyState`, with a small button as `action` if the user can create the content | `pr/IntentCard`, `pr/OverviewTab` |
| One part of a card, or one tab of a list inside a page | One line of secondary text | `blast/PriorPulls`, `app/repos/[repoId]/conventions/_components/ConventionTabsList` |
| A search or filter matches nothing | `NoMatches`, which repeats the text and clears it | `app/agents/[id]/_components/AgentEditor/_components/SkillsTab` |
| The repository in the URL is unknown | `RepoNotFound` | `components/repo-not-found` |

## Failures

A failed action shows a toast unless the page shows the error itself. For that rule and for failed loads, see [`data-flow.md`](data-flow.md#errors).

| Situation | Use | Copy from |
|---|---|---|
| The page's main item didn't load | `ErrorState` with `fullScreen` and `onRetry` | `app/repos/[repoId]/pulls/[number]/page.tsx` |
| A list or a tab didn't load, and it was all there was to show | `ErrorState` with `onRetry` | `app/skills/[id]/_components/SkillEditor/_components/VersionsTab` |
| A card, or one part of a page or card, didn't load, and other content stays around it | One line with `role="alert"` and a small secondary button | `pr/BlastRadiusCard`, `blast/PriorPulls` |
| An action failed, and the page shows the error itself | `Alert` with `variant="error"`, above the content it belongs to. `pr/IntentCard` still has an older red box of its own | `blast/IndexAlerts` |
| A form field or an input is invalid or refused | Small red text with `role="alert"` under it | `app/_components/SkillFormFields`, `app/skills/_components/ImportSkillDrawer/_components/ImportUrlForm` |

An editor tab saved with a Save button confirms with a success toast (`useToast` in `lib/toast.tsx`). Copy `app/skills/[id]/_components/SkillEditor/_components/ConfigTab`.

## Warnings and notes

- **Something the reader must not miss:** `Alert`, with the button that helps in `action` and a longer list in `details`.
  - `variant="info"` explains how a list or a form works, in a sentence or two that the reader needs before using it. Leave out `title` for the compact form. Text that only adds detail stays a quiet note. Copy `app/_components/ContextTab` (the order hint).
  - `variant="warning"` is a note beside the content. Copy `blast/IndexAlerts` (incomplete index).
  - `variant="error"` is announced at once. Copy `app/skills/_components/InjectionPanel` (detected prompt injection; a skill that wasn't checked gets `warning`).
- **A skill's injection check next to its name:** `app/_components/InjectionBadge`. A passed check shows only with `shouldShowClean`.
- **A quiet note:** one line of small muted text, as in `pr/DiffTab` (no review yet).
- **A note about a block or a section:** a short text with an `Info` icon, as in `blast/CollapsibleBlock` (`note`) and `app/settings/[section]/_components/SettingsView/_components/SettingsModels`.
- **A footer of a card or block:** a `border-t` line on `bg-bg-surface`. Copy `ConventionCard` or `blast/CollapsibleBlock`.

## Dialogs, menus and confirmations

| Element | Used for | Copy from |
|---|---|---|
| `Modal` | A create form, a delete dialog, a diff, a large view (`size="full"`) | `app/skills/_components/CreateSkillModal`, `blast/BlastGraphModal` |
| `Drawer` | A two-step import, a run's trace with tabs, the preview of a list item | `app/skills/_components/ImportSkillDrawer`, `pr/RunTraceDrawer`, `app/_components/ContextTab/_components/DocumentDrawer` |
| `Dropdown` | A menu of actions | `app/skills/_components/AddSkillMenu` |
| Popover | A read-only list opened from counts | `components/findings-summary` |
| Popover | A short explanation behind an info button next to a title | `app/repos/[repoId]/context/_components/DocumentsView/_components/DocumentList/_components/SearchPatternsInfo` |

- **Footer of a create, delete or diff dialog:** buttons on the right, `ghost` for cancel or close, then the main action.
- **Asks for confirmation first:** deleting an agent, a skill, a run or a review run, and removing a repository.
- **No confirmation:** restoring a skill version, which saves it as a new version so nothing is lost.
- **While its action runs, a dialog can't be closed:** pass no `onClose`, and disable cancel. Copy `DeleteSkillModal`.
- **What closes them:**
  - `Modal`: the close button and a click outside. Escape only with `closeOnEscape`, which the graph dialog and the "Attach the document" dialog set.
  - `Drawer`: the close button and a click outside.
  - `Dropdown`: choosing an item, a click outside, or a second click on its button.
  - Findings popover: a click outside, a second click on the counts, Escape, scrolling or resizing.
  - Info button popover: a click outside, a second click on the button, Escape, which returns focus to the button, or tabbing away.

## Buttons and links

| `Button` kind | Used for |
|---|---|
| `primary` | The main action: create, save, generate, add |
| `secondary` (default) | Retry and other actions beside the content |
| `ghost` | Cancel, discard, back, and low-weight actions |
| `tertiary` | An icon-only button in a card's title row; a view switch, with `active` and `aria-pressed` |
| `danger` | Delete a skill, cancel a running review, a pressed Reject |

- **Small buttons** (`size="sm"`) go in title rows, cards and toolbars.
- **A "Preview | Raw" switch** between two views of one text: `app/_components/DocumentViewSwitch`. It uses plain buttons, because the kit's `Button` paints a hover background and both parts would look alike.
- **Icons:** pass the `icon` prop. An icon-only button gets `aria-label` and `title`, or use `IconBtn` with `label`. `IconBtn` can't be disabled, so use a `Button` for that.
- **Why a control is disabled:** a switch locked by the injection check says why in its `title`, and an `InjectionBadge` shows nearby. Copy `app/skills/_components/SkillCard`.
- **A link out of the app:** a new tab, with `rel="noopener noreferrer"`. For a file and line, use `MonoLink` with `href`.
- **Underline on hover and keyboard focus:** copy `blast/BlastGraphModal/_components/FileBox` or `blast/PriorPulls/_components/PriorPullRow`. On an `a`, Tailwind color and underline classes need `!`, because the kit's global rule wins over them.
- **Focus ring:** the global `:focus-visible` rule draws it. Where a border wraps an icon and an input, the wrapper takes the ring with `focus-within`, as in `SkillsListView`.

## Keyboard focus

- **Closing a `Modal`** returns focus to the element that had it when the dialog opened. Not every browser focuses a clicked button, so `pr/BlastRadiusCard` focuses its button before it opens the graph.
- **Inside a `Modal`**, focus starts on the dialog (or an `autoFocus` child) and Tab stays inside. `Drawer` doesn't move, keep or return focus.
- **Closing the findings popover with Escape** returns focus to the counts.
- **An item leaves a list** (deleted or moved) and focus was lost with it: `lib/hooks/useFocusAfterRemoval.ts` moves it to the next item. Copy `SkillsListView`.
- **A focused button moves to another place:** `blast/FocusHandover` gives focus to the new one.
- **A retry that keeps its message and button on screen:** `lib/hooks/useRetryableError.ts` with `LoadingButton`, as in `blast/PriorPulls`.

## Lists and cards

- **A card on the PR Overview tab:** `Card` with a `SectionLabel` title, and its badge or buttons in `right`. Copy `pr/IntentCard`, except for how it shows a failed load.
- **A list cut with "N more" and "Show fewer":** `blast/ExpandableList`, as in `blast/PriorPulls/_components/PriorPullRow`.
- **A block that starts closed:** `blast/CollapsibleBlock`, with an icon, title, count and optional note.
- **A row that opens:** the header is a `button` with `aria-expanded`. Copy `blast/BlastSymbolRow` or `pr/DiffTab/_components/DiffGroup`.
- **Separators:** a `border-border` line between the sections of a card.
- **A count next to a heading or block title:** `Badge`, as in `blast/CollapsibleBlock` and `app/agents/[id]/_components/AgentEditor/_components/SkillsTab`.
- **A count on a tab:** the `count` of `Tabs`, as in `ConventionTabsList`.
- **Findings by severity:** `FindingsSummary` from `components/findings-summary`.
- **A list the user checks, orders and saves in an editor tab:** `app/_components/ContextTab`, one component for the agent and skill editors, with a filter that turns reordering off, Save and Discard, and a preview drawer.
- **A repository document:** reuse `DocumentText`, `DocumentPathTitle`, `DocumentTypeBadge` and `DocumentProblemBadge` from `app/_components/`.
- **A long path:** `BreakablePath` from `@devdigest/ui`, which wraps it after `/` and `-`.

Known gaps in keyboard and screen reader support are in [`refactoring-backlog.md`](refactoring-backlog.md), "Forms and accessibility" and "Tailwind and the UI kit".
