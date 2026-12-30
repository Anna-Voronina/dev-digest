# Lesson 5: Project Context for agents and skills

## Summary

- **Project Context page:** a new item in the sidebar lists the repository's Markdown documents from `specs/`, `docs/` and `insights/`, and every `INSIGHTS.md`. Each one shows its type, its estimated tokens and how many agents use it. The page has a search, a preview, the commit of the local copy and a "Re-sync" button. Documents can't be edited in the app, because the next re-sync would overwrite the changes. "Edit on GitHub" opens them there.
- **Documents for agents and skills:** both editors have a Context tab where documents are attached by hand, put in order and saved. An agent also gets the documents of its active skills, and the tab says which skill sends them. "Attach to…" on the page attaches one document to several agents and skills at once.
- **Token estimates before a review:** every document shows its estimate, and the agent's total updates with each checkbox. Above 4,000 tokens there is a warning, but everything is still sent. For agents that review file by file, a note says that the documents are sent once per changed file.
- **Documents in the review prompt:** a review reads the attached files from the local copy of the default branch, never from the PR. They go into `## Project context` as untrusted blocks, each document once. Our own instruction after them asks the model to check the changes against their rules and to name the document's path in the finding. A document can't remove or soften a finding.
- **Only paths are saved:** the database keeps the path and the order for each repository, not the text. A document that is missing, empty or larger than 100 KB is skipped, and the review goes on.
- **Run trace:** it lists the sent documents with their tokens and where each one came from, the skipped ones with the reason, and the full text that was sent.
- **"Raw" view:** the preview has a switch that shows the text as a review sends it, with a mark for invisible characters. HTML comments stay visible in the preview, because the model reads them too.
- **Search pattern:** `PROJECT_DOCS_PATTERN` in `server/.env` changes which files are found. A pattern that starts with `!` leaves files out. Files that git stores as symlinks are never documents.
- **New endpoints:** `GET /repos/:id/documents`, `GET /repos/:id/documents/text`, `GET /repos/:id/attachments`, two `PUT` routes that save the list of an agent or a skill, and `POST /repos/:id/attachments/changes` for the dialog. None of them calls GitHub or a model.
- **Re-sync fixed first:** "Rebuild index" now says why it failed, works for any default branch and keeps the old local copy after a failed download. GitHub errors are logged without the token.
- **Repo map kept after a re-sync:** when a re-sync brought only documents, reviews lost the "Repo skeleton" part of the prompt. The map now moves to the new commit too.
- **Trace of another workspace:** `GET /runs/:id/trace` now answers 404 for a run of another workspace.
- **Agent workflow:** a new `spec-creator` agent writes the spec before anything is planned, and `planner` became `implementation-planner`. Every task and test refers to a criterion of the spec, `/code-review` runs together with the reviewers, and specs that cover several packages moved from `docs/specs/` to `specs/`.

### How it was built

Built with the project's subagents, with a stop for my decision after the steps:

- `brainstorm`**:** compared ways to attach documents. I chose attachments that belong to one repository and name a path in it.
- `spec-creator`**:** wrote the spec from the task, the design and my answers. It grew to 89 criteria, because I changed the design after seeing the built pages, and the reviews found cases that it didn't decide.
- `implementation-planner`**:** reviewed the spec and wrote the plan with 10 tasks.
- `implementer`**:** built the 10 tasks, partly in parallel, then my design changes and the fixes I chose after the reviews.
- `architecture-reviewer`**:** found a shared button that was imported from the private folder of another feature, and rules inside components. The button is in the UI kit now, and the rules are in `client/src/domains/project-context/utils.ts`.
- `security-reviewer`**:** found that a PR's author can make a review send all documents once per changed file, which I left for the backlog, and that "Raw" missed some invisible characters, which is fixed.
- `/code-review`**:** found the most bugs, such as symlinks that were listed as documents, links to the wrong branch for a new repository, and a save that could undo a change from another window.
- `/pr-self-review`**:** found the lost repo map and a save error that stayed on the screen.
- `test-writer`**:** TODO: final number of tests. It found no bugs in its first run. I also had the code broken on purpose in 15 places: the tests noticed 12, and the missing ones were added.
- `plan-verifier`**:** the early check found 5 of 83 criteria with a gap. TODO: result of the full verification.
- `doc-writer`**:** TODO

### Engineering insights

TODO: after the wrap-up step.

- **`client/INSIGHTS.md`:**
  - Requests to the local API wait while the browser is offline, unless `networkMode: "always"` is set.
  - How long a mutation's error stays on the page after its component is gone.
- **`server/INSIGHTS.md`:**
  - Git commands in a damaged clone can work on the DevDigest repository itself, so the folder is checked first.
  - How to read the state of a re-sync or an index build.
  - Errors from GitHub requests can quote the token.

## Critical changes

- **New dependency:** `picomatch` in `server/`. Run `pnpm install` there.
- **Migration:** `0022_marvelous_mockingbird.sql` adds the tables `agent_documents` and `skill_documents`. Run `pnpm db:migrate` in `server/`.
- **New environment variable, optional:** `PROJECT_DOCS_PATTERN` in `server/.env`. Empty means the default folders.

## References

- **Plans:** `docs/plans/2026-12-29-project-context.md`, `docs/plans/2026-12-29-resync-fix.md`
- **New spec:** `specs/2026-12-29-project-context.md`
- **Changed specs:** `specs/blast-radius.md`, `specs/skills.md`

## Checklist

- [ ] I ran `/pr-self-review` and fixed the critical findings
- [ ] Typecheck + tests pass in changed packages (`reviewer-core` change → also `server`)
- [ ] `server` or `reviewer-core` change → `pnpm check:layers` passes in `server`
- [ ] New behaviour has tests
- [ ] No secrets, `.env` or `server/clones/` committed
- [ ] UI text → in `messages/en/*.json`, not hardcoded
- [ ] Docs / insights updated if needed
- [ ] Schema change → new migration via `pnpm db:generate`, old ones untouched
- [ ] `@devdigest/shared` change → made in both copies
