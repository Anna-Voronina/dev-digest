# Data model: pull requests, runs and reviews

How the tables behind a review fit together. The columns are in `src/db/schema/`.

```mermaid
flowchart LR
  REPO["repos"] --> PR["pull_requests"]
  PR --> RUN["agent_runs<br/>one execution of an agent"]
  AGENT["agents"] --> RUN
  RUN --> TRACE["run_traces<br/>prompt, output and log"]
  PR --> REVIEW["reviews<br/>the result of a finished run"]
  RUN -. "run_id, no foreign key" .-> REVIEW
  REVIEW --> FINDING["findings"]
  PR --> INTENT["pr_intent<br/>why the PR was opened and its scope"]
  PR --> BRIEF["pr_brief<br/>what the PR does, its risks and where to start"]
```

## Run or review?

- A **run** is one attempt. It exists even if it failed. It holds the status, time, tokens and cost.
- A **review** is the result. It exists only if the run finished. It holds the verdict, summary and score.
- `agent_runs` also stores copies of the score, finding count and blocker count, taken when the run finished. Accepting or dismissing a finding later doesn't change them.

## Intent and scope

- `pr_intent` holds one intent per PR (`pr_id` is its key). The `intent` module owns it, and it goes away with the PR.
- `findings.scope` is the label against that intent: `in_scope`, `out_of_scope` or `unclear`. It is empty when the review didn't ask for labels.

## PR brief

- `pr_brief` holds one brief per PR (`pr_id` is its key), as one JSON value with the hash of the PR version it was generated from. The `brief` module owns it, a new brief replaces the old one, and it goes away with the PR.
- A value that doesn't match the module's schema (`SavedBrief`) is read as "no brief".

## What a delete removes

| Deleted | Also removed | Kept |
|---|---|---|
| Run (`DELETE /runs/:id`) | its trace, its review and the findings | nothing |
| Review (`DELETE /reviews/:id`) | its findings | the run, with its trace and cost |
| Agent | its versions, skill links and document attachments | its runs, with `agent_id` empty; its reviews, with the old `agent_id` |
| Skill (`DELETE /skills/:id`) | its versions, its links to agents and its document attachments | runs and traces that used it |
| Repo | its pull requests, with their reviews, intents and briefs; the document attachments for it | the runs, with `pr_id` empty |

- `reviews.run_id` and `reviews.agent_id` have no foreign key, so the database doesn't update or clean them. That's why `deleteAgentRun` deletes the review itself, and why reviews keep the id of a deleted agent.
- Deleting a review or run doesn't clear `last_reviewed_sha`, so the PR can still show as reviewed.

## Two different statuses

- `pull_requests.status` is GitHub's state: `open`, `merged` or `closed`. Exception: `needs_review` is the column's default, and the seeded PRs are stored with it. To find open PRs, exclude `merged` and `closed` instead of matching `open`.
- The review statuses in the PR list (`needs_review`, `reviewed`, `stale`) don't come from this column. `deriveReviewStatus` works them out each time the PR list is read. The rules are in [`../specs/pr-list.md`](../specs/pr-list.md).

## Skills

- `skills` holds the text; `skill_versions` keeps old bodies. Only a body change bumps `skills.version`.
- `skill_versions.created_at` is when that version was replaced, not when it was written. A version's own date is the `created_at` of the version before it, or `skills.created_at` for the first one (`buildSkillVersionSummaries` in `modules/skills/version-history.ts`).
- The current version's note is in `skills.version_note`. It moves to `skill_versions.note` when the body is replaced.
- `skills.injection_status` and `injection_findings` are the injection check's result for the current text. A constraint allows `enabled` only when the status is `clean`, so a raw insert with `enabled: true` must set both.
- `agent_skills` links agents to skills, with `order` (prompt order) and `enabled` (the per-agent switch).
- A skill reaches a prompt only when `skills.enabled` and `agent_skills.enabled` are both true. The query is `listActiveSkills` in `modules/reviews/repository/skill.repo.ts`.
- `agent_count` and `skill_count` are counted from `agent_skills` on read, never stored. The rules are in [`../../specs/skills.md`](../../specs/skills.md).

## Document attachments

- `agent_documents` and `skill_documents` link an agent or skill to one path in one repository, with `order` (prompt order). The `project-context` module owns both.
- They hold no text: documents are read from the repository's local copy. So a row can point at a file that no longer exists, and it stays until the user detaches it.
- Neither table has a `workspace_id`. Scope a query through the agent or skill.
- Saving locks the agent or skill rows first, so two saves of one list run one after the other. It changes no `version`.
- What can be attached is in [`../../specs/2026-12-29-project-context.md`](../../specs/2026-12-29-project-context.md).

## Empty tables

The schema already contains tables for later milestones. Among the ones near reviews, `multi_agent_runs`, `ci_runs` and `memory` are empty on purpose. Don't delete them.
