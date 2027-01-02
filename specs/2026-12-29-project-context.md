# Spec: Project Context

- **Spec ID:** 2026-12-29-project-context
- **Status:** implemented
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
- **Non-goal:** fixing re-sync. This was a separate task, done before this feature, and its rules are in [Blast Radius](blast-radius.md). This feature needs four results from it:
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
- **Document:** a Markdown file in the local copy that matches the search pattern, except those that AC-67 and AC-84 leave out.
- **Attachment:** a link from one agent or skill to one path in one repository, with its place in the order. It stores no text. It belongs to one repository, because the same path can be a different file in another one.
- **Active skill:** a skill that is on, both itself and for the agent.
- **Unusable document:** an attached document that a review can't use, for one of these reasons:
  - "missing" - it isn't in the list of documents: deleted, renamed, no longer matching the search pattern, or a symlink in git
  - "too large" - it is over the size limit of AC-42
  - "empty" - it has only spaces and line breaks, or nothing at all

## Acceptance criteria

### Finding documents

- **AC-1:** The server shall list the `.md` files of the repository's local copy that are at any depth in a folder named `specs`, `docs` or `insights`, and the files named `INSIGHTS.md` in any folder. There is no maximum number.
- **AC-67:** The server shall leave out files in the folders that the code index skips: `node_modules`, `dist`, `build`, `coverage`, `.next`, `out`, `vendor` and `.git`, also with another search pattern.
- **AC-84:** The server shall leave out a file that git stores as a symlink, also when the local copy holds it as a small text file, and with every search pattern. So it isn't listed, can't be attached and isn't sent, and where it is already attached, it counts as "missing". Two rare cases are an exception, see [Known limits](#known-limits).
- **AC-2:** WHERE another search pattern is set in `server/.env`, the server shall use it instead of the default one, for all repositories, from the next start of the server.
- **AC-85:** WHERE a glob in `PROJECT_DOCS_PATTERN` starts with `!`, the server shall leave out every file that the rest of this glob matches, also when another glob matches the file. The order of the globs doesn't matter. If all of them start with `!`, no document is found. So `!(a|b)/**` leaves out everything in the top folders `a` and `b`.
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
- **AC-9:** The footer of the Project Context page shall show the number of documents found in the repository and their token total, attached or not, in this form: "Indexed: 12 files · ≈ 1,240 tokens total". Without any documents, the page shall show no footer, because the text of AC-61 or AC-63 stands in its place.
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
- **AC-18:** The page shall keep the selected document in its address. Without one, the page shall show the first document of the list and write it into its address too. If the document in the address isn't in the list, the page shall show the first one but keep the address, so that the document opens again when a later reload has it.
- **AC-19:** "Used by N agents" shall count the agents that have the document attached in this repository, directly or through an active skill. Each agent counts once, also when it is switched off.
- **AC-20:** The page shall have an "Edit on GitHub" link, which opens the edit page of the selected document, on the default branch, in a new tab.
- **AC-21:** The page shall show the commit of the local copy. An info button next to the page's title shall open a small dropdown with the search patterns, one per line, and say that they are set in `PROJECT_DOCS_PATTERN` in `server/.env`. The dropdown also opens and closes with the keyboard.
- **AC-22:** WHEN the user presses "Re-sync", the page shall start a re-sync of the local copy, disable the button and show "Re-syncing…" until it ends.
- **AC-23:** WHEN a re-sync succeeds, the page shall reload the commit, the list, the footer and the shown document. The document in the page's address stays open as long as it is in the list, also when the page had written it there by itself. If it is gone, AC-18 applies.
- **AC-24:** IF a re-sync fails, THEN the page shall show an error and keep the list and the commit it had. If the download worked and only indexing failed, the page shall show the error too, but reload the same things as in AC-23, because the local copy is new.
- **AC-25:** IF a re-sync hasn't ended after 3 minutes, THEN the page shall stop waiting, reload the list once and say that it may still be running.

### Attaching from the page

- **AC-26:** WHEN the user presses "Attach to…" in the preview, the page shall open a dialog with all agents and skills of the workspace, each with a checkbox. Those that have the document attached in this repository are already checked. The user can check and uncheck several of both.
- **AC-81:** The dialog shall have the title "Attach the document". The button that opens it stays "Attach to…".
- **AC-27:** The dialog shall show for each checked agent, for each one the user has just unchecked, for each one whose total changes because of a skill, and for each one of AC-76 and AC-79, its token total before and after the change, also when both are the same, such as "≈ 2.1K → 3.3K tokens". The totals follow AC-10 and include the changes to skills made in the dialog.
- **AC-76:** WHILE an agent isn't checked, but gets the document through one or more of its active skills with the choices made in the dialog, the dialog shall name these skills under the agent's name, in the agent's skill order: "gets it from skill deprecation-policy" for one, "gets it from skills deprecation-policy, breaking-change" for several. For a document that is too large or empty, AC-79 applies instead.
- **AC-79:** WHILE the document is too large or empty, and an agent isn't checked, but has one or more active skills with this document attached with the choices made in the dialog, the dialog shall show under the agent's name a warning icon and, always visible next to it, a text with the names of these skills, in the agent's skill order: "skill deprecation-policy has it, but reviews skip it" for one, "skills deprecation-policy, breaking-change have it, but reviews skip it" for several.
- **AC-80:** The icon and text of AC-79 shall have a tooltip with the reason: "This file is too large, so a review doesn't send it." or "This file is empty, so a review doesn't send it." So that the reason can be read without a mouse, the dialog shall also say above the lists, as visible text, that the file is too large or empty.
- **AC-77:** The dialog shall show for each checked skill, and for each one the user has just unchecked, the token total of the skill's own documents before and after the change, in the form of AC-27. The totals follow AC-11. Skills never show the warning of AC-13.
- **AC-28:** WHEN the user saves the dialog, the server shall attach the document to each newly checked agent and skill, as the last one in its order, and detach it from each newly unchecked one. Their other attachments and the order stay as they are.
- **AC-29:** IF saving the dialog fails, THEN no attachment shall change, and the dialog shall stay open with the user's choices and an error.
- **AC-69:** The dialog, next to the skills, and the skill's Context tab shall say "Any agent using this skill inherits these documents."

### Context tabs

These apply to the "Context" tab of both the agent editor and the skill editor, unless one is named.

- **AC-70:** The tab shall have the title "Project context".
- **AC-30:** The tab shall show and save the attachments of the active repository only, and name that repository.
- **AC-86:** WHEN the user opens a repository by its address, also right after adding it, the app shall make it the active one. It stays active on the pages without a repository in their address, such as the agent and skill editors, also after a reload, until the user opens another repository.
- **AC-31:** The tab shall list the attached documents first, in their order, then on an agent's tab the documents of AC-41, then the other documents by path. Each row has a checkbox, the file name, its folder, its type and a preview button.
- **AC-32:** The tab shall show the number of attached documents as "N of M attached".
- **AC-33:** WHEN the user checks a document, the tab shall put it last among the attached ones. WHEN the user unchecks it, the tab shall move it back to its place among the documents that aren't attached, by AC-31.
- **AC-34:** The tab shall let the user reorder attached documents by dragging and with the keyboard.
- **AC-35:** WHILE a filter is set, the tab shall show only documents whose path contains the text, in any letter case, and reordering shall be off.
- **AC-36:** The tab shall change nothing on the server until the user presses Save. WHEN the user presses Discard, the tab shall return to the saved list.
- **AC-71:** The tab shall keep unsaved changes when the user opens another tab of the same editor, and drop them when the user switches the repository, the agent or the skill.
- **AC-37:** WHEN the user presses Save, the server shall replace the whole list of this agent or skill for this repository, also if it was changed elsewhere in the meantime. The last save wins, unless AC-43 refuses it. The error of AC-38 then names the path, so that the user can uncheck it and save again.
- **AC-38:** IF saving a tab fails, THEN the server shall keep the old list, and the tab shall show an error and keep the unsaved changes.
- **AC-39:** WHEN the user opens a preview, the tab shall show the document in a drawer, with its path, type, token count and "Used by N agents", and a button that says "Attach" or "Attached". The button changes the unsaved list, as the checkbox does. For a file over 100 KB, AC-74 applies.
- **AC-40:** The tab shall mark an unusable document with its reason: "missing", "too large" or "empty". An attached one stays in the list until the user unchecks it and saves, and after that only if an active skill of the agent has it.
- **AC-41:** The agent's tab shall show the documents of its active skills in the same list, in the order of AC-47, each document once and not dimmed, except one that a review can't use and that isn't attached to the agent itself: it is dimmed, because a review doesn't send it. A document that is also attached to the agent stands only among the agent's own ones. Checking a document attaches it to the agent too, and only then it can be dragged. One that a review can't use has the marks of AC-40, and it can't be checked.
- **AC-83:** WHEN an active skill of the agent has a document too, the document's row on the agent's Context tab shall name the skill: "also from skill breaking-change, sent once" when the document is checked, and "already sent through skill breaking-change" when it isn't. An unusable document says "skill breaking-change has it, but reviews skip it" instead. Several skills are named in the agent's skill order: "also from skills deprecation-policy, breaking-change, sent once", "already sent through skills deprecation-policy, breaking-change", and "skills deprecation-policy, breaking-change have it, but reviews skip it".

### Size and saving rules

- **AC-42:** The page and the tabs shall show a file over 100 KB (102,400 bytes) as "too large" and an empty file, as defined under "Terms", as "empty", and shall not let the user attach either. Where one is already attached, the user can still detach it.
- **AC-43:** IF a request newly attaches a document that isn't in the repository's list, is over 100 KB, is empty or has a path over 2,048 bytes, or if a request names a path twice, THEN the server shall refuse it with 400, name the path and change nothing, except as [Known limits](#known-limits) says. A path counts as newly attached when it isn't saved for this agent or skill at that moment, also if it was saved before and has been detached elsewhere. For a path over 2,048 bytes, the error says "its path is too long", and the document is still listed.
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
- **AC-61:** WHERE the repository has no documents, the page and the tabs shall show "No documents found", the search pattern, that it is set in `PROJECT_DOCS_PATTERN` in `server/.env`, and a "Re-sync" button. On the tabs, this button follows AC-22 to AC-25 too, for the parts that a tab shows.
- **AC-62:** IF the search or filter text matches nothing, THEN the page and the tabs shall say that no documents match. They shall also repeat the text and offer a button that clears it and puts the focus back into the field.
- **AC-63:** WHERE the repository has no local copy, the page and the tabs shall say that it isn't cloned yet.
- **AC-87:** WHILE the page or a tab says that the repository isn't cloned yet, it shall check again every 5 seconds, and show the documents once the clone is finished, without a reload by the user.
- **AC-88:** WHEN the page or a tab first gets the documents of a cloned repository, the links of AC-20 and AC-75 shall use the default branch that was saved after the clone, not the `main` that was assumed before it, except as [Known limits](#known-limits) says. This also holds if the clone finished while another page was open.
- **AC-64:** WHERE no repository was added, the tabs shall say to add one first.
- **AC-65:** IF a document contains HTML, scripts or images, THEN the preview shall not run or load them.
- **AC-78:** The preview on the page and in the drawer of the tabs shall show every HTML comment in full, with its `<!--` and `-->`, in gray monospace text that is smaller than the document's own text, because a review sends it too. The only exceptions are comments in parts that Markdown itself leaves out: a footnote that nothing refers to, and a table cell beyond the header's columns. "Raw" shows these too.
- **AC-82:** Above the text of a document, the page and the drawer of the tabs shall have a switch with "Preview" and "Raw". "Preview" is selected first. "Raw" shows the whole text exactly as a review sends it, as plain monospace text with its line breaks, and a visible mark with the code in place of each invisible character, such as "[U+200B]", except those of AC-89. The same invisible character several times in a row gets one mark with a count, such as "[U+200B × 12]". One thing differs from what a review sends: `</untrusted` is shown as it is in the file, although a review sends it as `<\/untrusted` (AC-49). The choice stays when the user opens another document on the same page or tab. On another page, agent, skill or repository, and after a reload, it starts with "Preview" again. A file that is too large or empty has no switch.
- **AC-89:** "Raw" shall show no mark for the characters in this list, except as [Known limits](#known-limits) says. Every other variation selector, zero-width joiner, zero-width non-joiner and tag character gets one:
  - spaces, non-breaking spaces, tabs and line breaks
  - a zero-width joiner or non-joiner between two letters of scripts whose spelling uses it, such as Arabic and Indic scripts
  - U+FE0E or U+FE0F directly after a real emoji, or U+FE0F in a keycap, which is a digit, `#` or `*` followed by U+FE0F and U+20E3. A digit, `#` or `*` alone isn't a real emoji
  - a zero-width joiner between the emoji of one emoji sequence, such as a family
  - the tag characters in the flags of England, Scotland and Wales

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
  - no local copy - a state of its own, not an empty list. The client asks again until the clone is finished - AC-63, AC-87
- **client → server, save a tab:** one agent or skill, the repository, and all attached paths in order. An empty list detaches everything - *on failure:* nothing changes. A refused path is named in the answer - AC-37, AC-38, AC-43
- **client → server, save the dialog:** one document, the repository, and the agents and skills to attach it to and to detach it from - *on failure:* nothing changes for any of them - AC-28, AC-29, AC-43
- **client → server, re-sync:** `POST /repos/:id/resync`, which exists. It also updates the code index, see [Blast Radius](blast-radius.md#rebuild-index) - *on failure:* after a failed download, the old copy stays in use. If only indexing failed, the new copy is used - AC-24
- **server → reviewer-core:** the documents with path and text, in prompt order - *without documents:* the part is left out - AC-47, AC-52
- **server → client, trace:** `GET /runs/:id/trace`, extended with the sent and the skipped documents - AC-54, AC-55
  - no information about documents - the run is older than this feature - AC-58

## Edge cases

- An attached document was deleted or renamed, became empty, grew past the size limit, or no longer matches the search pattern - skipped, recorded in the trace, and marked on the tab - AC-40, AC-51
- An attached document became a symlink in git - it counts as "missing" - AC-40, AC-51, AC-84
- The same list is changed in two windows - the last save wins, also when the other change came from the dialog - AC-37
- A list is saved with a path that was detached elsewhere and is missing, too large or empty now - the save is refused, and the error names the path - AC-37, AC-38, AC-43
- A document that the user has just checked disappears before the save - the same - AC-37, AC-38, AC-43
- The clone of a new repository takes long or fails - the page and the tabs keep saying that it isn't cloned yet, and keep checking while they are open - AC-63, AC-87
- A re-sync downloads the code, but indexing fails - the error shows next to the new list and commit - AC-24
- All globs in `PROJECT_DOCS_PATTERN` start with `!` - "No documents found" - AC-61, AC-85
- All attached documents are unusable - the review runs with the prompt it has without documents - AC-51, AC-52
- The PR changes an attached document - the review uses the version of the local copy. The change is visible only in the diff - AC-46
- The document was changed on GitHub, but not re-synced - the review uses the old text, and the page shows the commit it comes from - AC-21, AC-46
- Two repositories have the same path - each has its own attachments - AC-30, AC-46
- An agent and its skills have the same document - sent and counted once, and the agent's Context tab lists it once and says so - AC-10, AC-41, AC-47, AC-83
- The "Attach to…" dialog is opened for a document that is too large or empty, and an active skill of an unchecked agent has it - the agent's row says that reviews skip it, and why - AC-79, AC-80
- Two documents have the same file name - lists show the path or folder too - AC-16, AC-31
- A finding about a broken rule doesn't point to a changed part, or is minor and outside the PR's scope - it can be dropped or hidden like any other finding, see [review output](../reviewer-core/specs/review-output.md)
- A repository is removed and added again - its attachments are gone - AC-45, AC-72

## Known limits

- **Two saves of the same list at the same moment can keep an unusable document attached.** If one save detaches it while the other still has it, the second one can save it without a check (AC-43). It then shows as "missing", "too large" or "empty", and a review skips it, until the user unchecks it and saves.
- **A symlink can be listed on a disk that ignores upper and lower case,** such as the default on macOS. This happens if its folder's name in git differs only in case from another folder of the repository, such as `Docs` and `docs`. The document's text is then the path that the symlink points to (AC-84). This doesn't end by itself.
- **A file that a re-sync turns into a symlink can still count as a document for a moment.** The list, the preview or a review can then read the path that it points to as the document's text (AC-84). This ends with the re-sync, but a review that has read it uses it for the whole run (AC-46).
- **Links to GitHub can keep `main` after the first clone.** This happens if the one reload of the repository list fails, or if the first request for that list was sent before the clone was finished and is still running (AC-88). It ends with the next reload of the list, such as a successful re-sync or a reload of the browser.
- **"Raw" shows a mark for U+FE0E or U+FE0F after some emoji:** country flags, the flags of England, Scotland and Wales, keycaps, and a skin tone that stands alone (AC-89). This is always so, and it hides nothing.

## Non-functional requirements

- **Cost:** no extra model call, a warning when the total is high, and a size limit per document. The total itself has no limit - AC-13, AC-42, AC-53
- **Security:** documents and their paths stay untrusted, and are read only inside the local copy. Symlinks are never documents - AC-5, AC-48, AC-49, AC-84
- **Privacy:** the text of attached documents goes to the provider of the agent's model, and stays in the run's trace until the run is deleted - AC-48, AC-56. When the user generates a [PR Brief](2026-12-30-pr-brief.md#what-the-model-gets), the text of the documents attached to all enabled agents and to their active skills also goes to the provider of the "Risk Brief" model, by AC-32 there. It isn't kept in a trace, because a brief has no run
- **Accessibility:** reordering works with the keyboard. Types, the marks of unusable documents, the token warning and the marks of invisible characters are written as text, not only as a color. The reason in a tooltip can also be read without a mouse - AC-3, AC-13, AC-34, AC-40, AC-80, AC-82

## Inputs and provenance

- Documents: path, type, size, text and tokens - `[deterministic: local copy]`
- Commit of the local copy - `[deterministic: local copy]`
- Attachments, their order and the search pattern - `[user input]`
- Active skills and their order - `[reused: skills]`
- Findings about broken rules - `[reused: review run]`, no new LLM call

## Untrusted inputs

- Document text in the prompt - treated as data, never as instructions, with a size limit. It can lead to a finding, but can't remove or soften one - AC-42, AC-48, AC-49, AC-50
- File and folder names in the prompt - treated the same way - AC-48, AC-49
- Document text in "Preview" - shown as formatted text only, and HTML comments as plain text. What Markdown leaves out shows only in "Raw" - AC-65, AC-78, AC-82
- Document text in "Raw" - shown as plain text only, with a visible mark in place of each invisible character. Those that belong to the spelling of a script or to an emoji have none - AC-82, AC-89

## Design sources

- The user's request and later decisions. They win over the design. The user agreed to add `INSIGHTS.md` to the default pattern `**/{specs,docs,insights}/**/*.md`.
- Screenshots and exported HTML "DevDigest Design (standalone)":
  - **Project Context page:** list, preview and footer. Different on purpose: all search folders instead of `.devdigest/specs/`, full paths, token counts and a search field for the list, "Attach to…", the switch between "Preview" and "Raw", "Edit on GitHub" instead of the Edit tab, "Re-sync" instead of "Re-index", and "tokens total" instead of "chunks" in the footer. No coverage ring, and no buttons for new files, folders and uploads.
  - **Empty page:** different texts, because "Every agent reads them as grounding context" is wrong: documents are attached by hand.
  - **Context tabs and preview:** rows, order, counts, the agent's token total, "over 4K soft cap" and the sentence about agents that inherit a skill's documents. Different on purpose:
    - **Title:** "Project context" on both tabs. The design has "Project context to use" for the skill.
    - **Added:** tokens in every row, a total for a skill, Save and Discard, the documents of an agent's skills in the same list, with a text that names the skill, marks for unusable documents, and separate states for "no documents" and "no match".
    - **Left out:** the "Serializes as" box, because it groups paths by type and a review uses the order of the list. "Injected … into every run" too, because documents go only into reviews and PR Briefs of their own repository.
    - **Dragging:** only attached rows, as on the Skills tab.
    - **Preview button:** only an icon on both tabs. The design has the word "Preview" on the agent's tab.
    - **Counter:** "N of M attached" on both tabs. The design has "N attached" on the skill's tab.
  - **Run trace:** "Specs read" and the name of the prompt block. Different on purpose: one block per document instead of one for all. The window with search and copy exists already.
- Screenshots of the built page and the "Attach to…" dialog, from 2026-12-30. The user's decisions about them are in AC-21, AC-27 and AC-76 to AC-81, and win over what the screenshots show.

## Open questions

None

## Changelog

The spec was first approved on 2026-12-29. The changes of that day came from the review before planning, and those of 2026-12-30 from the user's look at the built pages, from the first review of the finished build and from its full verification:

- 2026-12-29 - added AC-74, changed AC-7, AC-17, AC-39 - a file over 100 KB has no preview, and its token count comes from its size - its text would be too long to load and show
- 2026-12-29 - changed AC-13, AC-27 - the "Attach to…" dialog also shows the totals of agents that change because of a skill - attaching to a skill changes every agent that uses it
- 2026-12-29 - changed AC-18, AC-23 - the page shows the first document when the one in its address is gone - this case was missing
- 2026-12-29 - added AC-75 - relative links in a document open on GitHub - inside the app they would lead nowhere
- 2026-12-29 - changed AC-54, AC-55, AC-56 - the trace of a failed run lists the documents too, without their text - the user can see what the run was given
- 2026-12-29 - changed AC-61 - "Re-sync" on the tabs follows the rules of the page - its behavior was missing
- 2026-12-29 - changed AC-6 - a run trace of another workspace is answered with 404 - the trace now holds the text of documents
- 2026-12-30 - changed AC-21 - the search patterns are in a dropdown behind an info button, one per line, instead of always visible on the page - the user chose this after seeing the built page
- 2026-12-30 - added AC-76, changed AC-27 - the "Attach to…" dialog says which skills give an unchecked agent the document, and always shows that agent's total - a total next to an unchecked agent had no explanation
- 2026-12-30 - added AC-79, AC-80 - for a document that is too large or empty, the dialog says with a warning icon and a tooltip that reviews skip it - "gets it from skill …" would be wrong there
- 2026-12-30 - added AC-81 - the dialog has the title "Attach the document" - the "…" belongs on the button, which opens a dialog
- 2026-12-30 - added AC-77 - the dialog also shows totals for skills - only agents had them
- 2026-12-30 - added AC-78 - HTML comments in the preview look different from the document's own text, and are never hidden - they looked like normal text, and the user wants to see everything that goes to an agent
- 2026-12-30 - added AC-82 - a switch shows a document as "Preview" or "Raw" - formatted Markdown leaves out text that a review sends, such as link definitions, unused footnotes and invisible characters
- 2026-12-30 - added AC-83 - the agent's Context tab says when an active skill has a document too - it is sent and counted once, but the tab didn't say so
- 2026-12-30 - changed AC-62 - a search or filter without a match repeats the text and has a button that clears it - the user wanted a better empty state after seeing the built pages
- 2026-12-30 - changed AC-31, AC-41 - the agent's Context tab shows the documents of its skills in the same list, each document once, instead of in read-only groups at the end - the user had to scroll through the whole list to find them
- 2026-12-30 - changed AC-83 - an unusable document that a skill has says that reviews skip it, and there are texts for several skills - it showed no text before, and the form for several skills was missing
- 2026-12-30 - changed AC-32 - the skill's Context tab shows "N of M attached" too - the two tabs differed without a reason
- 2026-12-30 - changed AC-33, AC-40 - where an unchecked document goes, and how long an unusable one stays, when an active skill has it too - the old texts didn't fit the one list of AC-31 and AC-41
- 2026-12-30 - added AC-84 - a file that git stores as a symlink isn't a document - the local copy holds only the link's target as text, and it was listed as a document
- 2026-12-30 - added AC-85 - a glob that starts with `!` leaves files out, also one such as `!(a|b)/**` - it added files instead, and `!(a|b)/**` as a pattern of its own would also hide folders that only start with `a` or `b`, such as `api`
- 2026-12-30 - changed AC-61 - "No documents found" also says where the search pattern is set - the dropdown of AC-21 isn't shown there
- 2026-12-30 - changed AC-9 - without documents, the page has no footer - the old text also asked for "Indexed: 0 files"
- 2026-12-30 - changed AC-18, AC-23 - the page writes the document it opened by itself into an address without one, and a re-sync keeps it. An address whose document isn't in the list stays as it is - a re-sync could replace the open document, and a list that lacked it for a moment would have replaced its address for good
- 2026-12-30 - changed AC-24 - the page reloads when the download worked and only indexing failed - the local copy is new then
- 2026-12-30 - added AC-86 - a repository opened by its address becomes the active one - a Context tab could save for another repository
- 2026-12-30 - changed AC-37, AC-43 - a path that was detached elsewhere counts as newly attached, and a refused save names the path - the two rules contradicted each other
- 2026-12-30 - changed AC-43 - a path over 2,048 bytes can't be attached - this limit was missing
- 2026-12-30 - added AC-87, AC-88 - the page and the tabs show the documents once the clone is finished, with links to the real default branch, also if the clone finished while another page was open - the user had to reload the page
- 2026-12-30 - changed AC-78 - comments in parts that Markdown leaves out show only in "Raw" - the old text said that the preview never hides a comment
- 2026-12-30 - changed AC-82, added AC-89 - which characters get no mark, and when "Raw" goes back to "Preview" - marks inside words and emoji would only disturb, but of the variation selectors only U+FE0E and U+FE0F change how an emoji looks, and the other 254 could hide text. The old text also didn't say what happens on another page or tab
- 2026-12-30 - changed AC-82 - "Raw" shows one mark with a count for a repeated invisible character, and `</untrusted` as it is in the file - the old text asked for one mark each, and for exactly what a review sends
- 2026-12-30 - changed AC-41 - a skill's document that a review can't use is dimmed, unless it is attached to the agent itself - the verification compared the spec with the built code, and AC-41 had no exception
- 2026-12-30 - changed AC-43, AC-84, AC-88, AC-89, added five known limits - the rare cases in which these criteria don't hold are named - the verification compared the spec with the built code, and the user accepted these cases
- 2026-12-31 - changed "Privacy" and "Design sources", no criterion - attached documents also go to the "Risk Brief" model when the user generates a brief - the [PR Brief](2026-12-30-pr-brief.md) uses them, and the old texts named only reviews
