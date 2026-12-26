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
```

## Run or review?

- A **run** is one attempt. It exists even if it failed. It holds the status, time, tokens and cost.
- A **review** is the result. It exists only if the run finished. It holds the verdict, summary and score.
- `agent_runs` also stores copies of the score, finding count and blocker count, taken when the run finished. Accepting or dismissing a finding later doesn't change them.

## Intent and scope

- `pr_intent` holds one intent per PR (`pr_id` is its key). The `intent` module owns it, and it goes away with the PR.
- `findings.scope` is the label against that intent: `in_scope`, `out_of_scope` or `unclear`. It is empty when the review didn't ask for labels.

## What a delete removes

| Deleted | Also removed | Kept |
|---|---|---|
| Run (`DELETE /runs/:id`) | its trace, its review and the findings | nothing |
| Review (`DELETE /reviews/:id`) | its findings | the run, with its trace and cost |
| Agent | its versions and skill links | its runs, with `agent_id` empty; its reviews, with the old `agent_id` |
| Skill (`DELETE /skills/:id`) | its versions and its links to agents | runs and traces that used it |
| Repo | its pull requests, with their reviews and intents | the runs, with `pr_id` empty |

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
- `agent_count` and `skill_count` are counted from `agent_skills` on read, never stored. The rules are in [`../../docs/specs/skills.md`](../../docs/specs/skills.md).

## Empty tables

The schema already contains tables for later milestones. Among the ones near reviews, `pr_brief`, `multi_agent_runs`, `ci_runs` and `memory` are empty on purpose. Don't delete them.
