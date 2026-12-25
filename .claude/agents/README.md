# Agents

A map of the Claude Code subagents in this folder: what each one does, what it may touch, and what it passes on. The rules themselves are in the agent files.

These agents help to build DevDigest. The review agents inside the product are described in [`docs/agent-prompts/`](../../docs/agent-prompts/README.md).

## Overview

| Agent | Responsibility | Doesn't do | Model |
| --- | --- | --- | --- |
| [`researcher`](researcher.md) | Answers questions about this repo or outside sources, with evidence | Change anything | `sonnet` |
| [`planner`](planner.md) | Turns a request into a Development Plan split into tasks | Write code, config or other docs | `opus` |
| [`implementer`](implementer.md) | Builds tasks from an approved plan, backend or UI, and runs the existing tests | Write tests, review architecture or security, commit | `sonnet` |

**Why these models:** a mistake in the plan carries over into every task, so planning uses `opus`. Research and building have a narrower scope, so they use `sonnet`.

## Inputs and outputs

| Agent | Input | Output |
| --- | --- | --- |
| `researcher` | A question | A report in the chat, or clarifying questions |
| `planner` | A feature, fix or refactoring request | `docs/plans/<YYYY-MM-DD>-<topic>.md` and a short summary, or clarifying questions |
| `implementer` | The plan's path, a task ID (several only for small dependent tasks), and whether it's the only one running | Uncommitted changes on the current branch, and a report in the chat |

## How they work together

1. **Research, if needed:** `researcher` answers open questions. Its report can go into the planning request.
2. **Plan:** `planner` saves the plan, and the user approves it or asks for changes.
3. **Build:** one `implementer` per task, in parallel only where the plan allows it. If the plan is the problem, it goes back to `planner`.
4. **Finish:** new tests, the migration if there is one, the final checks, then `engineering-insights` in the main session.
5. **Review:** the user runs `/pr-self-review` before opening a PR.

Agents can't ask the user directly. The main session passes on their questions and the answers.

**Not created yet:** the test writer and the architecture and security reviewers that the plans refer to.

## Permissions

| Agent | Tools | Limits set by instructions |
| --- | --- | --- |
| `researcher` | `Read`, `Bash`, `WebSearch`, `WebFetch` | `Bash` only reads, or runs existing checks |
| `planner` | `Read`, `Grep`, `Glob`, `Write` | Writes only its plan in `docs/plans/` |
| `implementer` | `Read`, `Edit`, `Write`, `Bash` | Changes only the files its task owns. Git is read-only, and it never migrates or seeds the database |

- **Enforced:** the tool lists. [`.claude/settings.json`](../settings.json) also blocks reading secret files, but only partly in `Bash`: a recursive `grep` or a script can still read them, so the agents are told not to.
- **Not enforced:** the limits in the last column. After a run, `git status` shows stray files, but not commits or database changes.

## Sources for the Planner and Implementer

### From this project

- **Project rules:** the root and package `AGENTS.md` files, `docs/`, `specs/` and `INSIGHTS.md`. `TESTING.md` tells the Planner which suite a test belongs to.
- **Skills:** both agents load the same eight [skills](../skills/README.md), so plans and code follow the same rules. They read `security` only when a task needs it.
- **Skill for each file:** [`skill-map.mjs`](../skills/pr-self-review/scripts/skill-map.mjs), also used by `/pr-self-review`.
- **Team decisions:** one Implementer for backend and UI, committed plans, a separate test writer, and the code style. No worktrees: implementers share the current branch, and file ownership keeps parallel tasks apart.

### From official Anthropic guides

| Practice | Source | In `planner.md` | In `implementer.md` |
| --- | --- | --- | --- |
| One job and only the tools it needs | [Subagents](https://code.claude.com/docs/en/sub-agents) | `tools`, "Rules" | `tools`, "Rules" |
| Skills load in full, but their linked files don't | [Subagents](https://code.claude.com/docs/en/sub-agents), [Skill authoring](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices) | `skills`, "Steps" | `skills`, "Skills" |
| Numbered steps and exact templates | [Skill authoring](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices) | "Steps", "Plan format" | "Steps", "Report format" |
| Subagents can't ask the user | [Subagents](https://code.claude.com/docs/en/sub-agents) | "Questions format" | "Stop and report" |
| A written definition of done, checked with evidence | [Best practices](https://code.claude.com/docs/en/best-practices) | "Done when" in the plan | "Checks", "Report format" |
| Work is handed over as a file | [Multi-agent research](https://www.anthropic.com/engineering/multi-agent-research-system) | "Steps" | "Steps" |
| One feature at a time | [Long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) | "Splitting into tasks" | `description` |
| Parallel workers own different files | [Agent teams](https://code.claude.com/docs/en/agent-teams) | "Splitting into tasks" | "Rules" |

## Adding or changing an agent

1. Create `<name>.md` in this folder with at least `name` and `description`. The main session uses the description to choose the agent, so say when to use it and what to give it.
2. Give it only the tools it needs.
3. Don't preload a skill that has `disable-model-invocation: true`, such as `pr-self-review`. It won't load.
4. Update this map, also when an agent's model, tools, input or output changes.
