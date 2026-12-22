# Skills

Reusable review instructions that can be linked to many agents. A skill is text only: it's never run.

## Rules

- **A skill has four fields:** name, description, type (`rubric`, `convention`, `security`, `custom`) and a Markdown body. It stores no files.
- **The description is the skill's interface,** written as a directive ("Flag new branches that no test covers"). The editor shows this hint under the field.
- **A skill reaches an agent's prompt only when both switches are on:** the skill's own Enabled and its link to that agent.
- **Order:** the agent's skill order sets the order of the skill blocks in the prompt.
- **Each skill is its own block** inside `## Skills / rules`: `### <name>`, the description, then the body. An agent with no active skills gets the same prompt as before.
- **Skill blocks aren't wrapped in `<untrusted>`,** because they're meant to be instructions. Trust is checked at import instead.
- **Counts aren't stored.** A skill's agent count and an agent's skill count are counted from `agent_skills` when the list is read. Both include disabled links.
- **Versions:** saving a changed body bumps `version` and keeps the old body in `skill_versions`. Changing the name, description, type or Enabled doesn't.
- **Version notes:** when the body changes, the user can add a note on what changed (up to 200 characters). A note sent without a body change is ignored. Without a note, the row shows how many lines changed since the version before it ("+3 −1 lines"), "Initial version" for the first one, "Line break at the end" when nothing else changed, or "No note" when too much changed to count: over 1,000 lines in one version, or over 5,000 in the newer versions together.
- **Restoring a version** saves its body as a new version with the note "Restored from vN". History is never rewritten, and Enabled, name, description and type stay as they are. If the body already equals the current one, nothing is saved.
- **A skill starts switched off if the user didn't write its text** (imported or extracted from a repo), unless the request says otherwise.
- **Deleting a skill removes it from every agent.** It can be deleted from its card or the Config tab; both ask to confirm first. Deleting the open skill returns to `/skills`.

## Import

- **Accepted files:** `.md` or `.markdown`, or a `.zip`. A file can be up to 1 MB; a zip can have at most 200 entries and 5 MB unpacked.
- **Nothing is run or written to disk.** The file is read in memory, and only the chosen Markdown file is unpacked.
- **Chosen file:** `SKILL.md` at the root, else a single `SKILL.md` in a folder, else the only `.md` file. Anything else is refused (400).
- **Other files** are listed in the preview as skipped and never stored.
- **Front matter:** `name`, `description` and `type` are read by a plain `key: value` parser. A `---js` block is dropped with a warning and never evaluated.
- **Fallbacks:**
  - Name: front matter, then the first `# ` heading, then the file or folder name.
  - Description: if it's missing, the preview shows a warning.
  - Type: if it's missing or invalid, it becomes `custom` and the preview shows a warning.
- **Preview, then confirm.** `POST /skills/import/preview` saves nothing. The skill is saved only after the user confirms, with `source: imported_file` and switched off.

## Where it's shown

- `/skills`: card grid with name, type, description, Enabled switch, delete button, agent count and version; Add menu with Create and Import.
- `/skills/[id]`: skill list plus the Config, Preview and Versions tabs. The version in the header opens Versions.
- Versions tab: every version, newest first, with its note and date. Diff shows what restoring that version would change in the current body, unless more than 2,000 lines differ.
- Agent editor → Skills tab: each skill's current version; assign, switch on or off for this agent, reorder, remove.
- Agents list: the skill count on each card.
- Run trace drawer: one block per skill, with its name, version and estimated tokens.
- Live Log: one `Loaded skill <name> vN (~N tokens)` line per skill, or `No active skills`.

## API

- `GET /skills`, `GET /skills/:id`, `POST /skills`, `PUT /skills/:id`, `DELETE /skills/:id`
- `GET /skills/:id/versions` (newest first, current included, without bodies) and `GET /skills/:id/versions/:version` (with the body)
- `POST /skills/:id/versions/:version/restore`: returns the skill
- `POST /skills/import/preview`
- `GET /agents/:id/skills` (ordered list) and `PUT /agents/:id/skills` (replaces the whole list). Unknown, duplicate or other-workspace skills are refused (400).
- `GET /agents`: each agent includes `skill_count`.

## Data

- `skills`, `skill_versions`, `agent_skills` (`order`; `enabled` added in migration `0011`; an index on `skill_id` in `0012`)
- `skills.version_note` and `skill_versions.note` (migration `0017`)
- `PromptAssembly.skill_blocks`: name, version and text of each skill used in the run

## Known limits

- Versions keep the body only, not the name, description or type.
- The run trace shows a skill's version but doesn't link to it, because traces don't store the skill id.
- Agent version snapshots record skill ids only. Changing a skill or a link's switch doesn't bump the agent's version.
- Token counts per skill are estimates: characters ÷ 4, rounded up. The live log and the trace use the same rule.
- Reordering uses up and down buttons; there's no drag and drop.
