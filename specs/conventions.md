# Conventions

Finds a repo's coding conventions with one model call. The user reviews them and turns the accepted ones into a skill.

## Extraction

- **Input:** the top 12 source files from `repoIntel.getConventionSamples()`, plus ESLint, Prettier and TypeScript configs from the root and the first two folder levels of the sampled paths (at most 8). Missing configs are skipped.
- **Files come from the local clone,** through `readContainedFile`. Repo code is never run, and GitHub isn't called. The scan only runs `git rev-parse HEAD` in the clone: before reading the files, and again after them when the first read gave a commit.
- **Long files are cut** at a line end: 8,000 characters per source file, 3,000 per config. Evidence is searched only in the part that was sent.
- **One model call per scan,** with the workspace's `conventions` model (Settings → Feature Models). An answer that doesn't match the schema or takes over 120 seconds fails the scan; the model isn't asked again. Only a request the provider refused (rate limit, server error) is resent.
- **Repo text is sent as untrusted data** (`wrapUntrusted`).
- **At most 15 candidates.** Low confidence is shown, not hidden.

## Evidence

- **Code checks every candidate; the model isn't trusted.** The path must be a file that was sent, and the snippet must match consecutive lines in it. Only indentation and outer blank lines are ignored. A snippet needs at least 6 letters or digits, and its first 20 lines are stored.
- Candidates that fail are dropped, and the number is logged.
- The stored snippet and line numbers come from the file, not from the model.
- Each convention also stores the commit the clone was at when it was scanned. There is no commit when it can't be read, isn't a 7 to 40 character hex id, or changed while the files were read (for example a re-analyze); the scan still runs.

## Decisions

- **Status:** `pending`, `accepted` or `rejected`. It can be changed at any time; clicking the active button again returns the card to pending.
- **Only the rule text can be edited** (1–300 characters). Editing doesn't change the status.

## Card

- Top to bottom: the rule with its edit button in the top-right corner, the category and status badges, the evidence, the confidence, then a footer with the status in words and Accept and Reject.
- While the rule is edited, Save and Cancel are stacked to the right of the text field, where the edit button was. Accept and Reject stay in the footer.
- A snippet over 10 lines shows its first 10, with "Show all N lines". Copy always copies the whole snippet.
- The evidence header links to those lines on GitHub, at the scanned commit, so the lines still match after new commits. No link when the commit is unknown. Private repos ask for a GitHub sign-in.
- A failed scan shows a panel above the cards (or the empty state) with the server's message and Retry. It replaces the error toast. It's cleared when the next scan starts. TanStack Query forgets a failed scan 5 minutes after the page stops showing it (counted from when you first leave), so after a longer absence the panel may be gone, or disappear while you look.
- The page's own text is in `client/messages/en/conventions.json`. Shared components keep their own: the skill form in the Create skill modal uses `skills.json`, the unknown-repo message `common.json`, and the UI kit's built-in labels ("Close", "Retry") are English in the kit.

## Tabs

- Pending, Accepted and Rejected, each with its count. Pending is the default, and the page switches to it after a successful re-scan.
- The tab is kept in the URL (`?tab=`), so a reload or a shared link keeps it.
- A decision moves the card to its tab; clicking the active decision again moves it back to Pending. Editing a rule doesn't move it.
- When a decision is saved, screen readers hear "Moved “<rule>” to <tab>"; a failed save announces nothing. Decisions saved in quick succession are each announced.
- Once the card has left, if the focus was lost with it, the focus moves to the next card's first decision button, or to the tabs when the tab is now empty. Switching tabs cancels this, unless you're back on the original tab when the save returns. A running scan cancels it too.
- The card list is labelled with the current tab ("Pending conventions"), because the kit's tabs don't mark the active one for screen readers.
- An empty tab says so. Create skill still uses every accepted convention.

## Re-scan

- Replaces pending candidates, edited ones included. Accepted and rejected ones stay.
- A new candidate is skipped if it repeats another one or a decided one: the same rule text (ignoring case and punctuation), or the same file and snippet.
- A failed scan changes nothing.
- Only one scan per repo runs at a time. Cards can't be changed on the page while it runs.

## Skill

- **Create skill** merges the accepted conventions, never pending or rejected ones, into one Markdown text. Everything can be edited before saving.
- Defaults: name `repo-conventions`, type `convention`, switched off, and a description written as an instruction: flag broken conventions as SUGGESTION, or WARNING when the wrong pattern spreads, and only in changed code.
- Saved through `POST /skills` with `source: extracted` and the evidence files. From there it's an ordinary skill: see [`skills.md`](skills.md).
- Later changes to the conventions don't change the skill.

## API

- `GET /repos/:id/conventions`: candidates, highest confidence first, and the last scan, or `null` if there was none.
- `POST /repos/:id/conventions/extract`: runs a scan and returns the same shape. At most 10 per minute.
- `PUT /conventions/:id`: `rule`, `status` or both.
- Errors: 400 not cloned or not indexed, 404 not in this workspace, 409 a scan is already running, 422 invalid input, 502 the model failed or gave an invalid answer, 500 `config_error` the model's API key is missing.

## Data

- `conventions`: rule, category, evidence (path, snippet, lines), confidence, status. All are required. The database checks the status, a confidence from 0 to 1, and line numbers from 1 with the end not before the start (migration `0014`).
- `repos.conventions_scanned_at` and `conventions_sample_count`: the last scan. They tell "never scanned" from "nothing found".
- `conventions.evidence_commit_sha`: the scanned commit, for the GitHub link (migration `0015`; null for older rows). The database checks its format (migration `0016`).

## Known limits

- Only JavaScript and TypeScript repos give samples, because the index covers nothing else.
- Line numbers match the clone at the time of the scan.
- The same convention in other words, with other evidence, isn't recognized as a repeat.
- The cost of a scan isn't stored or shown.
- After a page reload during a scan, the page doesn't show that the scan is still running. A second scan answers 409; reload again to see the result.
- With OpenAI and Anthropic, a scan that hits the time limit isn't stopped at the provider, which may still charge for it.
- Skill names aren't unique, so creating a skill twice makes two.
