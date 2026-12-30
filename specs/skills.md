# Skills

Reusable review instructions that can be linked to many agents. A skill is text only: it's never run.

## Rules

- **A skill has four fields:** name, description, type (`rubric`, `convention`, `security`, `custom`) and a Markdown body. It stores no files.
- **The description is the skill's interface,** written as a directive ("Flag new branches that no test covers"). The editor shows this hint under the field.
- **A skill reaches an agent's prompt only when both switches are on:** the skill's own Enabled and its link to that agent.
- **Order:** the agent's skill order sets the order of the skill blocks in the prompt.
- **Each skill is its own block** inside `## Skills / rules`: `### <name>`, the description, then the body. An agent with no active skills gets the same prompt as before.
- **Skill blocks aren't wrapped in `<untrusted>`,** because they're meant to be instructions. The injection check decides which skills can be enabled instead. The text of a skill's attached documents never goes into its block: it's sent separately, as [untrusted documents](2026-12-29-project-context.md#in-a-review).
- **Counts aren't stored.** A skill's agent count and an agent's skill count are counted from `agent_skills` when the list is read. Both include disabled links.
- **Versions:** saving a changed body bumps `version` and keeps the old body in `skill_versions`. Changing the name, description, type or Enabled doesn't.
- **Version notes:** when the body changes, the user can add a note on what changed (up to 200 characters). A note sent without a body change is ignored. Without a note, the row shows how many lines changed since the version before it ("+3 −1 lines"), "Initial version" for the first one, "Line break at the end" when nothing else changed, or "No note" when too much changed to count: over 1,000 lines in one version, or over 5,000 in the newer versions together.
- **Restoring a version** saves its body as a new version with the note "Restored from vN". History is never rewritten, and Enabled, name, description and type stay as they are. If the body already equals the current one, nothing is saved.
- **A skill starts switched off if the user didn't write its text** (imported or extracted from a repo), unless the request says otherwise. No request can switch on a skill that didn't pass the injection check.
- **Deleting a skill removes it from every agent.** Its document attachments are removed too, in every repository, but the files stay. A skill can be deleted from its card or the Config tab; both ask to confirm first. Deleting the open skill returns to `/skills`.

## Built-in skills

- **The seed creates eight skills** with their agents: four for Test Quality Reviewer, four for API Contract Reviewer. The texts are in `server/src/db/seed-skills.ts`.
- **They are saved as `clean` without the check,** because the texts are part of this repo and reviewed like code, and seeding must work without a model key. Editing one runs the check as usual.
- **Skills are added only together with a new agent.** Seeding again doesn't change or restore skills and links the user edited or removed.

## Injection check

- **Only a skill that passed can be enabled,** whatever its source (built-in skills are seeded as passed). The server returns 409 otherwise, and a database constraint enforces it too. There is no "enable anyway".
- **Status:** `clean`, `flagged` (with reasons and quotes) or `unchecked` (the check hasn't run, or couldn't).
- **What is checked:** the name, description and body, because all three go into the prompt.
- **Two steps:**
  1. Code looks for characters nobody can see (invisible Unicode, text-direction overrides). Any of them flags the skill, and the model isn't asked.
  2. One model call judges what the text makes the reviewer do. The text is sent as untrusted data. There is no list of forbidden phrases.
- **Quotes are verified.** A quote that isn't in the text is dropped; the reason stays.
- **A contradictory answer counts as flagged:** the model says the skill is clean but still lists findings.
- **Model:** `skill_injection` in Settings → Feature Models. An unusable answer or more than 60 seconds fails the check.
- **When it runs:** at import preview, on create, when the name, description or body changes, on restore, and with "Check now" / "Check again".
- **Edited text that doesn't pass is still saved,** and the skill is switched off. It's `unchecked` when the check couldn't run.
- **While text is being saved or restored,** the Config tab's fields are locked, because the check can take a while.
- **A result is saved only for the text it was made for.** If the skill changed in the meantime, the server returns 409 (`skill_changed`) and the page loads the current skill.
- **The check button** is on every skill's page, and on the card of an unchecked skill. A flagged skill's card has only the badge, because the next step is to edit the text. A pass unlocks the Enabled switch but doesn't turn it on. When the check can't run, an error is shown and the last result stays.
- **The same text and model aren't checked twice** while the server runs, so repeating the check doesn't change a result. Parallel checks of the same text share one model call. To unlock a flagged skill, edit its text (or choose another model).
- **Skills from before the check** (migrations `0018`–`0020`) were switched off and are `unchecked`. Their agent links stayed.

## Import

- **Two ways:** a file or a link. Both give the same preview.
- **Accepted files:** `.md` or `.markdown`, or a `.zip`. A file can be up to 1 MB; a zip can have at most 200 entries and 5 MB unpacked.
- **Accepted links:** public `https` links to one Markdown file, up to 1 MB, answered within 10 seconds. A GitHub file page (`/blob/`) is read as its raw file. Web pages and zips are refused.
- **Links are untrusted.** The server refuses private and local addresses, custom ports and links with a password. It checks the address it connects to, and every redirect (at most 3). It sends no cookies or tokens.
- **Nothing is run or written to disk.** The file is read in memory, and only the chosen Markdown file is unpacked.
- **Chosen file:** `SKILL.md` at the root, else a single `SKILL.md` in a folder, else the only `.md` file. Anything else is refused (400).
- **Other files** are listed in the preview as skipped and never stored.
- **Front matter:** `name`, `description` and `type` are read by a plain `key: value` parser. A `---js` block is dropped with a warning and never evaluated.
- **Fallbacks:**
  - Name: front matter, then the first `# ` heading, then the file or folder name.
  - Description: if it's missing, the preview shows a warning.
  - Type: if it's missing or invalid, it becomes `custom` and the preview shows a warning.
- **HTML comments** get a warning, because an agent reads them but the preview may not show them.
- **Preview, then confirm.** The preview requests save nothing. The skill is saved only after the user confirms, with `source: imported_file` or `imported_url`, and switched off. A flagged skill can be saved too; it stays locked.

## Where it's shown

- `/skills`: card grid with name, type, description, Enabled switch, delete button, agent count and version; Add menu with Create, Import from file and Import from URL.
- **A flagged skill shows "Injection detected"** on its card, on its page above all tabs (with the reasons), in the import preview and in the agent's Skills tab. An unchecked one shows "Not checked". A clean one shows "No injection found" on its page only, so the others stand out in lists. The Enabled switch is locked in all of these.
- `/skills/[id]`: skill list plus the Config, Preview, Context and Versions tabs. The Context tab shows the project documents attached to the skill; its rules are in [Project Context](2026-12-29-project-context.md). The version in the header opens Versions.
- Versions tab: every version, newest first, with its note and date. Diff shows what restoring that version would change in the current body, unless more than 2,000 lines differ.
- Agent editor → Skills tab: every skill in one list with its current version, and a filter.
  - The skills on for this agent come first, in prompt order. The rest follow by name.
  - Switching a skill on puts it last in the prompt order. Switching it off unlinks it from the agent.
  - Only skills that are on can be reordered, by dragging the handle or with the keyboard. The handle is dimmed and disabled for skills that are off, and for all skills while a filter is set.
  - Nothing changes for the agent until the user saves. Save and Discard stay visible at the bottom while the list scrolls.
  - A skill that didn't pass the check can be switched off here, but not on.
- Agents list: the skill count on each card.
- Run trace drawer: one block per skill, with its name, version and estimated tokens.
- Live Log: one `Loaded skill <name> vN (~N tokens)` line per skill, or `No active skills`.

## API

- `GET /skills`, `GET /skills/:id`, `POST /skills`, `PUT /skills/:id`, `DELETE /skills/:id`
- `GET /skills/:id/versions` (newest first, current included, without bodies) and `GET /skills/:id/versions/:version` (with the body)
- `POST /skills/:id/versions/:version/restore`: returns the skill
- `POST /skills/:id/injection-check`: checks the skill now and returns it
- `POST /skills/import/preview` (a file) and `POST /skills/import/url-preview` (a link)
- `GET /agents/:id/skills` (ordered list) and `PUT /agents/:id/skills` (replaces the whole list). Unknown, duplicate or other-workspace skills are refused (400).
- `GET /agents`: each agent includes `skill_count`.

## Data

- `skills`, `skill_versions`, `agent_skills` (`order`; `enabled` added in migration `0011`; an index on `skill_id` in `0012`)
- `skills.version_note` and `skill_versions.note` (migration `0017`)
- `skills.injection_status` and `skills.injection_findings` (migration `0018`); the constraint `skills_enabled_only_when_clean` (`0020`)
- `PromptAssembly.skill_blocks`: name, version and text of each skill used in the run

## Known limits

- The injection check is a model's judgement: it can miss an attack or flag a safe skill. Read a skill before you enable it.
- Enabling any new or edited skill needs a working model key.
- The link a skill was imported from isn't stored.
- Versions keep the body only, not the name, description or type.
- The run trace shows a skill's version but doesn't link to it, because traces don't store the skill id.
- Agent version snapshots record skill ids only. Changing a skill or a link's switch doesn't bump the agent's version.
- Token counts per skill are estimates: characters ÷ 4, rounded up. The live log and the trace use the same rule.
- `agent_skills.enabled` can still be false for links made through the API or before the one-list Skills tab. The tab shows them as off, and saving removes them.
