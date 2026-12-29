# Spec: Project Context

- **Spec ID:** 2026-12-29-project-context
- **Status:** approved
- **Packages:** `client`, `server`, `reviewer-core`
- **Supersedes:** None

## Problem and user

A review sees the diff, but not the rules the project has written down in its Markdown documents. A change can look fine and still break one of them, and nobody is told. The user of DevDigest wants to pick the documents a reviewer has to know, see what they cost in tokens, and check afterwards what was sent.

## Goals and non-goals

- **Goal:** find the repository's Markdown documents and read them in the app.
- **Goal:** attach documents by hand to agents and skills, and see while choosing how many tokens they add to a review.
- **Goal:** let a review check the changes against the rules in the attached documents, and name the document in the finding.
- **Goal:** show in the run trace which documents were used, their full text, and which were skipped.
- **Non-goal:** choosing documents automatically, chunks, embeddings, and the coverage ring of the design.
- **Non-goal:** creating, uploading or editing documents in the app, because the next re-sync would overwrite the changes.
- **Non-goal:** example attachments in the seed, because the demo repository has no local copy.
- **Non-goal:** fixing re-sync. Item 8 of the [backend refactoring backlog](../server/docs/refactoring-backlog.md) is done first, as a separate task with its own change in [Blast Radius](blast-radius.md). This feature needs four results from it:
  - the real default branch is saved, also for repositories that were added earlier
  - the app can read that its re-sync failed
  - a failed download leaves the old local copy as it is
  - starting a re-sync and reading its state answer 404 for a repository of another workspace

## User stories

- As a user, I want to find and read the project's documents, so that I know what I can attach.
- As a user, I want to attach documents to an agent or a skill, so that reviews know the project's rules.
- As a user, I want to see the token count while I choose, so that I know what the documents add to a review.
- As a user, I want to see what a run was given, so that I can explain its findings.

## Terms

- **Local copy:** DevDigest's clone of the repository. It holds the default branch as of the last re-sync, for example `main`. Reviews never read documents from a PR's version, because its author could then change a rule in the same PR that breaks it.
- **Document:** a Markdown file in the local copy that matches the search pattern.
- **Attachment:** a link from one agent or skill to one path in one repository, with its place in the order. It stores no text. It belongs to one repository, because the same path can be a different file in another one.
- **Active skill:** a skill that is on, both itself and for the agent.
- **Unusable document:** an attached document that a review can't use, for one of these reasons:
  - "missing" - it isn't in the list of documents: deleted, renamed, or no longer matching the search pattern
  - "too large" - it is over the size limit of AC-42
  - "empty" - it has only spaces and line breaks, or nothing at all

## Acceptance criteria

### Finding documents

- **AC-1:** The server shall list the `.md` files of the repository's local copy that are at any depth in a folder named `specs`, `docs` or `insights`, and the files named `INSIGHTS.md` in any folder. There is no maximum number.
- **AC-67:** The server shall leave out files in the folders that the code index skips: `node_modules`, `dist`, `build`, `coverage`, `.next`, `out`, `vendor` and `.git`, also with another search pattern.
- **AC-2:** WHERE another search pattern is set in `server/.env`, the server shall use it instead of the default one, for all repositories, from the next start of the server.
- **AC-3:** The server shall give each document one type, which the app shows as a badge with this word:
  - `insights` for a file named `INSIGHTS.md`
  - otherwise `specs`, `docs` or `insights`, after the closest folder with one of these names. `docs/specs/skills.md` is `specs`
  - `other` for a file in none of these folders, which is possible with another search pattern
- **AC-4:** The server shall list and read documents without calling GitHub or a model.
- **AC-5:** The server shall read only regular files inside the local copy, never one that a path or a symlink reaches outside it.
- **AC-6:** IF the repository, agent, skill or run trace belongs to another workspace, THEN the server shall answer 404 and show none of its data.

### Token counts

- **AC-7:** Every token count of a document shall be an estimate: its characters ÷ 4, rounded up. For a file over 100 KB, it is the file size in bytes ÷ 4, rounded up. A total is the sum of these. It covers only the documents, not the whole prompt.
- **AC-8:** Every list of documents on the page and the tabs shall show the token count of each document.
- **AC-9:** The footer of the Project Context page shall show the number of documents found in the repository and their token total, attached or not, in this form: "Indexed: 12 files · ≈ 1,240 tokens total".
- **AC-10:** The agent's Context tab shall show the token total for one review: the agent's own documents and those of its active skills. A document that appears several times counts once, and an unusable one doesn't count.
- **AC-11:** The skill's Context tab shall show the token total of the skill's own documents, without unusable ones.
- **AC-12:** WHEN the user checks or unchecks a document, the tab shall update its total before anything is saved.
- **AC-13:** WHILE the agent's total is above 4,000 tokens, the agent's Context tab shall show "over 4K soft cap" with a warning icon, and still let the user save. The "Attach to…" dialog shall do the same for each agent of AC-27 whose total after the change is above 4,000. The skill's tab has no warning.
- **AC-14:** The agent's Context tab shall show a note under the total that depends on the agent's review strategy: "Sent once per changed file" for one call per file, "On large PRs, sent once per changed file" for "Auto", and none for a single pass.

### Project Context page

- **AC-15:** The sidebar shall have a "Project Context" item in the group "WORKSPACE", which opens the page of the active repository.
- **AC-16:** The page shall list the repository's documents in alphabetical order of their paths, each with its path and type.
- **AC-68:** The page shall have a search field, which limits the list to documents whose path contains the text, in any letter case.
- **AC-17:** WHEN the user selects a document, the page shall show its text as formatted Markdown, with its path, type, token count and "Used by N agents". For a file over 100 KB, AC-74 applies.
- **AC-74:** WHEN the user opens a file over 100 KB, the page and the drawer of the tabs shall show "Too large to preview" instead of its text, with the rest of AC-17 and the "Edit on GitHub" link of AC-20.
- **AC-75:** WHEN the user opens a relative link in a document, such as `../docs/api.md`, the page and the drawer of the tabs shall open the file it points to on GitHub, in the same repository, on the default branch, in a new tab.
- **AC-18:** The page shall keep the selected document in its address. Without one, or if it isn't one of the repository's documents, the page shall show the first document of the list.
- **AC-19:** "Used by N agents" shall count the agents that have the document attached in this repository, directly or through an active skill. Each agent counts once, also when it is switched off.
- **AC-20:** The page shall have an "Edit on GitHub" link, which opens the edit page of the selected document, on the default branch, in a new tab.
- **AC-21:** The page shall show the commit of the local copy and the search pattern.
- **AC-22:** WHEN the user presses "Re-sync", the page shall start a re-sync of the local copy, disable the button and show "Re-syncing…" until it ends.
- **AC-23:** WHEN a re-sync succeeds, the page shall reload the commit, the list, the footer and the shown document. If that document is gone, AC-18 applies.
- **AC-24:** IF a re-sync fails, THEN the page shall show an error and keep the list and the commit it had.
- **AC-25:** IF a re-sync hasn't ended after 3 minutes, THEN the page shall stop waiting, reload the list once and say that it may still be running.

### Attaching from the page

- **AC-26:** WHEN the user presses "Attach to…" in the preview, the page shall open a dialog with all agents and skills of the workspace, each with a checkbox. Those that have the document attached in this repository are already checked. The user can check and uncheck several of both.
- **AC-27:** The dialog shall show for each checked agent, for each one the user has just unchecked, and for each one whose total changes because of a skill, its token total before and after the change, such as "≈ 2.1K → 3.3K tokens". The totals follow AC-10 and include the changes to skills made in the dialog.
- **AC-28:** WHEN the user saves the dialog, the server shall attach the document to each newly checked agent and skill, as the last one in its order, and detach it from each newly unchecked one. Their other attachments and the order stay as they are.
- **AC-29:** IF saving the dialog fails, THEN no attachment shall change, and the dialog shall stay open with the user's choices and an error.
- **AC-69:** The dialog, next to the skills, and the skill's Context tab shall say "Any agent using this skill inherits these documents."

### Context tabs

These apply to the "Context" tab of both the agent editor and the skill editor, unless one is named.

- **AC-70:** The tab shall have the title "Project context".
- **AC-30:** The tab shall show and save the attachments of the active repository only, and name that repository.
- **AC-31:** The tab shall list the attached documents first, in their order, then the other documents by path. Each row has a checkbox, the file name, its folder, its type and a preview button.
- **AC-32:** The tab shall show the number of attached documents: "N of M attached" for an agent, "N attached" for a skill.
- **AC-33:** WHEN the user checks a document, the tab shall put it last among the attached ones. WHEN the user unchecks it, the tab shall move it back to the others.
- **AC-34:** The tab shall let the user reorder attached documents by dragging and with the keyboard.
- **AC-35:** WHILE a filter is set, the tab shall show only documents whose path contains the text, in any letter case, and reordering shall be off.
- **AC-36:** The tab shall change nothing on the server until the user presses Save. WHEN the user presses Discard, the tab shall return to the saved list.
- **AC-71:** The tab shall keep unsaved changes when the user opens another tab of the same editor, and drop them when the user switches the repository, the agent or the skill.
- **AC-37:** WHEN the user presses Save, the server shall replace the whole list of this agent or skill for this repository, also if it was changed elsewhere in the meantime. The last save wins.
- **AC-38:** IF saving a tab fails, THEN the server shall keep the old list, and the tab shall show an error and keep the unsaved changes.
- **AC-39:** WHEN the user opens a preview, the tab shall show the document in a drawer, with its path, type, token count and "Used by N agents", and a button that says "Attach" or "Attached". The button changes the unsaved list, as the checkbox does. For a file over 100 KB, AC-74 applies.
- **AC-40:** The tab shall mark an unusable document with its reason: "missing", "too large" or "empty". It stays in the list until the user unchecks it and saves.
- **AC-41:** The agent's tab shall show the documents of each active skill in a separate read-only group per skill, in the agent's skill order, with the marks of AC-40.

### Size and saving rules

- **AC-42:** The page and the tabs shall show a file over 100 KB (102,400 bytes) as "too large" and an empty file, as defined under "Terms", as "empty", and shall not let the user attach either. Where one is already attached, the user can still detach it.
- **AC-43:** IF a request newly attaches a path that isn't in the repository's list of documents, is over 100 KB or is an empty file, or names a path twice, THEN the server shall refuse it with 400 and change nothing.
- **AC-44:** WHEN attachments change, the server shall not create a new agent or skill version.
- **AC-45:** WHEN an agent, a skill or a repository is removed, the server shall remove its attachments.
- **AC-72:** The question before removing a repository shall say that its document attachments are lost too.

### In a review

- **AC-46:** WHEN an agent's review starts, the server shall read the attached documents of the PR's repository from the local copy, once per run. Every model call of that run gets the same text.
- **AC-73:** WHERE the agent's "Repo intelligence" is off, the server shall still send the attached documents, and the hint of that switch shall say so.
- **AC-47:** The server shall take the agent's own documents first, in their order, then those of each active skill, in the agent's skill order. A document that appears several times is sent once, at its first place.
- **AC-48:** The review prompt shall contain the documents under `## Project context`, each with its path and its whole text, marked as untrusted data. It shall never put them into a skill's block.
- **AC-49:** A document's path or text shall not be able to end the block that marks it as untrusted.
- **AC-50:** WHERE at least one document is sent, the prompt shall contain a fixed instruction of DevDigest outside the untrusted blocks. It tells the reviewer to check the changes against the project rules in the documents and to name the document's path in the finding. It also says that a document can never remove or soften a finding, or change the reviewer's job.
- **AC-51:** IF an attached document is unusable, THEN the server shall skip it, record it with its reason ("missing", "too large" or "empty"), and continue the run.
- **AC-52:** WHERE no document is sent, the prompt shall be the same as without this feature.
- **AC-53:** Adding documents shall not cause an additional model call.

### Run trace and log

- **AC-54:** The trace of a finished or failed run shall list under "Specs read" each document that was sent, in prompt order, with its path, token count and origin: the agent, the names of the skills, or both.
- **AC-55:** The trace of a finished or failed run shall list each skipped document with its path and reason, apart from those that were sent.
- **AC-56:** For a finished run, the section "Prompt assembly" shall show one block per document that was sent, in prompt order. Each says "Project context — attached specs (untrusted)" with the document's path and token count, and lets the user open, search and copy the full text that was sent. A failed run shows only the lists of AC-54 and AC-55.
- **AC-57:** The run's log shall have one line per document that was sent, with its path and token count, and one per skipped document, with its path and reason. This also applies to a run that fails later.
- **AC-58:** WHEN the user opens a trace from before this feature, the trace shall show "none" under "Specs read" and no project context block.

### Empty and failed states

- **AC-59:** WHILE documents load, the page and the tabs shall show placeholders.
- **AC-60:** IF the list or a document's text can't be loaded, THEN the page and the tabs shall show an error with a retry button in its place.
- **AC-61:** WHERE the repository has no documents, the page and the tabs shall show "No documents found", the search pattern and a "Re-sync" button. On the tabs, this button follows AC-22 to AC-25 too, for the parts that a tab shows.
- **AC-62:** IF the search or filter text matches nothing, THEN the page and the tabs shall say that no documents match.
- **AC-63:** WHERE the repository has no local copy, the page and the tabs shall say that it isn't cloned yet.
- **AC-64:** WHERE no repository was added, the tabs shall say to add one first.
- **AC-65:** IF a document contains HTML, scripts or images, THEN the preview shall not run or load them.

### Verification

- **AC-66:** WHEN an agent reviews a PR in which a file in `api/` imports `db/`, and a document that says "the `api/` module must not import `db/` directly" is attached, the review shall have a finding on that import that names the document's path. This is checked by hand with a real model, because a model's answer can't be guaranteed.

To check AC-66, follow this order: merge the document to the default branch, re-sync, attach the document, then review a second PR that breaks the rule. If the document is only in the PR, the review doesn't get it.

## Workflow and module communication

This shows how a review gets its documents.

```mermaid
sequenceDiagram
  participant Run as Review run (server)
  participant Data as Saved attachments
  participant Copy as Local copy
  participant Engine as Review engine (reviewer-core)
  participant Model as Review model
  Run->>Data: attachments of the agent and its active skills, for the PR's repository
  Data-->>Run: paths in order, with their origin
  loop each path once
    Run->>Copy: read the document
    Copy-->>Run: text, or the reason why it is unusable
  end
  Run->>Engine: diff, skills, and documents with path and text
  Engine->>Model: prompt with the documents and our instruction
  Model-->>Engine: findings
  Engine-->>Run: checked findings and the prompt that was sent
  Run->>Run: save the trace with sent and skipped documents
```

- **client → server, list:** the page or a tab opens; repository id. Returns path, type, size, tokens and "Used by N agents" of each document, and the commit of the local copy - *on failure:* an error with retry - AC-60
  - no local copy - a state of its own, not an empty list - AC-63
- **client → server, save a tab:** one agent or skill, the repository, and all attached paths in order. An empty list detaches everything - *on failure:* nothing changes - AC-37, AC-38
- **client → server, save the dialog:** one document, the repository, and the agents and skills to attach it to and to detach it from - *on failure:* nothing changes for any of them - AC-28, AC-29
- **client → server, re-sync:** `POST /repos/:id/resync`, which exists. It also updates the code index, see [Blast Radius](blast-radius.md#rebuild-index) - *on failure:* the old copy stays in use - AC-24
- **server → reviewer-core:** the documents with path and text, in prompt order - *without documents:* the part is left out - AC-47, AC-52
- **server → client, trace:** `GET /runs/:id/trace`, extended with the sent and the skipped documents - AC-54, AC-55
  - no information about documents - the run is older than this feature - AC-58

## Edge cases

- An attached document was deleted or renamed, became empty, grew past the size limit, or no longer matches the search pattern - skipped, recorded in the trace, and marked on the tab - AC-40, AC-51
- The same list is changed in two windows - the last save wins, also when the other change came from the dialog - AC-37
- All attached documents are unusable - the review runs with the prompt it has without documents - AC-51, AC-52
- The PR changes an attached document - the review uses the version of the local copy. The change is visible only in the diff - AC-46
- The document was changed on GitHub, but not re-synced - the review uses the old text, and the page shows the commit it comes from - AC-21, AC-46
- Two repositories have the same path - each has its own attachments - AC-30, AC-46
- An agent and its skills have the same document - sent and counted once - AC-10, AC-47
- Two documents have the same file name - lists show the path or folder too - AC-16, AC-31
- A finding about a broken rule doesn't point to a changed part, or is minor and outside the PR's scope - it can be dropped or hidden like any other finding, see [review output](../reviewer-core/specs/review-output.md)
- A repository is removed and added again - its attachments are gone - AC-45, AC-72

## Non-functional requirements

- **Cost:** no extra model call, a warning when the total is high, and a size limit per document. The total itself has no limit - AC-13, AC-42, AC-53
- **Security:** documents and their paths stay untrusted, and are read only inside the local copy - AC-5, AC-48, AC-49
- **Privacy:** the text of attached documents goes to the provider of the agent's model, and stays in the run's trace until the run is deleted - AC-48, AC-56
- **Accessibility:** reordering works with the keyboard. Types, the marks of unusable documents and the token warning are written as text, not only as a color - AC-3, AC-13, AC-34, AC-40

## Inputs and provenance

- Documents: path, type, size, text and tokens - `[deterministic: local copy]`
- Commit of the local copy - `[deterministic: local copy]`
- Attachments, their order and the search pattern - `[user input]`
- Active skills and their order - `[reused: skills]`
- Findings about broken rules - `[reused: review run]`, no new LLM call

## Untrusted inputs

- Document text in the prompt - treated as data, never as instructions, with a size limit. It can lead to a finding, but can't remove or soften one - AC-42, AC-48, AC-49, AC-50
- File and folder names in the prompt - treated the same way - AC-48, AC-49
- Document text in the preview - shown as formatted text only - AC-65

## Design sources

- The user's request and later decisions. They win over the design. The user agreed to add `INSIGHTS.md` to the default pattern `**/{specs,docs,insights}/**/*.md`.
- Screenshots and exported HTML "DevDigest Design (standalone)":
  - **Project Context page:** list, preview and footer. Different on purpose: all search folders instead of `.devdigest/specs/`, full paths, token counts and a search field for the list, "Attach to…", "Edit on GitHub" instead of the Edit tab, "Re-sync" instead of "Re-index", and "tokens total" instead of "chunks" in the footer. No coverage ring, and no buttons for new files, folders and uploads.
  - **Empty page:** different texts, because "Every agent reads them as grounding context" is wrong: documents are attached by hand.
  - **Context tabs and preview:** rows, order, counts, the agent's token total, "over 4K soft cap" and the sentence about agents that inherit a skill's documents. Different on purpose:
    - **Title:** "Project context" on both tabs. The design has "Project context to use" for the skill.
    - **Added:** tokens in every row, a total for a skill, Save and Discard, groups for the documents of skills, marks for unusable documents, and separate states for "no documents" and "no match".
    - **Left out:** the "Serializes as" box, because it groups paths by type and a review uses the order of the list. "Injected … into every run" too, because documents go only into reviews of their own repository.
    - **Dragging:** only attached rows, as on the Skills tab.
  - **Run trace:** "Specs read" and the name of the prompt block. Different on purpose: one block per document instead of one for all. The window with search and copy exists already.

## Open questions

None

## Changelog

The spec was first approved on 2026-12-29. These changes came from the review before planning:

- 2026-12-29 - added AC-74, changed AC-7, AC-17, AC-39 - a file over 100 KB has no preview, and its token count comes from its size - its text would be too long to load and show
- 2026-12-29 - changed AC-13, AC-27 - the "Attach to…" dialog also shows the totals of agents that change because of a skill - attaching to a skill changes every agent that uses it
- 2026-12-29 - changed AC-18, AC-23 - the page shows the first document when the one in its address is gone - this case was missing
- 2026-12-29 - added AC-75 - relative links in a document open on GitHub - inside the app they would lead nowhere
- 2026-12-29 - changed AC-54, AC-55, AC-56 - the trace of a failed run lists the documents too, without their text - the user can see what the run was given
- 2026-12-29 - changed AC-61 - "Re-sync" on the tabs follows the rules of the page - its behavior was missing
- 2026-12-29 - changed AC-6 - a run trace of another workspace is answered with 404 - the trace now holds the text of documents
