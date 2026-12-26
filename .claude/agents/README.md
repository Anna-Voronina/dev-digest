# Agents

A map of the Claude Code subagents in this folder: what each one does, what it may touch, and what it passes on. The rules themselves are in the agent files, and where they come from is in [`sources.md`](sources.md).

These agents help to build DevDigest. The review agents inside the product are described in [`docs/agent-prompts/`](../../docs/agent-prompts/README.md).

## Overview

| Agent | Responsibility | Doesn't do | Model |
| --- | --- | --- | --- |
| [`researcher`](researcher.md) | Answers questions about this repo or outside sources, with evidence | Change anything | `sonnet` |
| [`brainstorm`](brainstorm.md) | Compares ways to build something, and recommends one | Choose for the user, plan tasks | `opus` |
| [`planner`](planner.md) | Turns a request into a Development Plan split into tasks | Write code, config or other docs | `opus` |
| [`implementer`](implementer.md) | Builds tasks from an approved plan, or a small bug fix without one, backend or UI, and runs the existing tests | Write tests, review architecture or security, commit | `sonnet` |
| [`architecture-reviewer`](architecture-reviewer.md) | Checks where code lives, what it depends on, and the project's structural rules, in a change or a folder | Review security, style or tests | `opus` |
| [`security-reviewer`](security-reviewer.md) | Finds vulnerabilities that a realistic attacker can use | Run or change anything | `opus` |
| [`test-writer`](test-writer.md) | Writes tests for finished code, from its requirements | Change production code | `sonnet` |
| [`plan-verifier`](plan-verifier.md) | Gives a verdict with evidence for every item of the plan and the request | Fix anything, give advice | `opus` |
| [`doc-writer`](doc-writer.md) | Documents implemented behavior, with diagrams, in the right place | Write code, `INSIGHTS.md` or plans | `sonnet` |

**Why these models:** a wrong approach or a mistake in the plan carries over into every task, so `brainstorm` and `planner` use `opus`. So do the two reviewers and `plan-verifier`, because a miss may not be caught later. Research, building and writing have a narrower scope, so they use `sonnet`: the verifier checks the tests, and the user checks new pages.

**Why these effort levels:** the `opus` agents use `high`, because they decide what gets built or check it. The `sonnet` agents use `medium`, because their scope is narrower and their results are checked. Every agent sets its own level, so it doesn't depend on the session or on the model's default.

## Inputs and outputs

| Agent | Input | Output |
| --- | --- | --- |
| `researcher` | A question | A report in the chat, or clarifying questions |
| `brainstorm` | The goal, known limits and decisions already made | Compared options with a recommendation, or questions, in the chat |
| `planner` | A feature, fix or refactoring request | `docs/plans/<YYYY-MM-DD>-<topic>.md` and a short summary, requirements to approve, or clarifying questions |
| `implementer` | The plan's path and a task ID (several only for small dependent tasks), or for a bug fix the bug, its cause and the expected behavior. Also whether it's the only one running | Uncommitted changes on the current branch, and a report in the chat |
| `architecture-reviewer` | The review package and the `check:layers` result, or a folder and that result | Findings in the chat |
| `security-reviewer` | The review package, and with a dependency change the lockfile diff and audit output | Findings in the chat |
| `test-writer` | The plan's path, or for a bug fix the bug, its cause and the expected behavior. Also the implementers' "For the test writer" and the start snapshot | Test files, and a report in the chat |
| `plan-verifier` | The original request word for word, the chosen approach if brainstorm ran, the user's corrections to the requirements if there were any, the plan's path, the start snapshot and the raw output of the final checks | The gaps, then one table row per item, in the chat |
| `doc-writer` | A topic or material, the plan's path if there is one, and a folder for drafts | A draft or edited pages, and a report in the chat |

## How they work together

### Pick a track

**No agents needed:** a quick, targeted change, such as a typo, a text or a single style value. The main session makes it and runs the package's checks. For anything else, pick a track.

| Track | When | Flow | Steps it skips |
| --- | --- | --- | --- |
| **Default** | There are several real ways, and a wrong choice is hard to undo | `brainstorm` → the user chooses → `planner` → the user approves → `implementer` → checks → `plan-verifier` | None |
| **Direct** | The user knows what to build, or an existing pattern clearly applies | `planner` → the user approves → `implementer` → checks → `plan-verifier` | 2 |
| **Bugfix** | The cause is known and the fix is small | `implementer` → checks | 2, 3 and 11 |
| **Docs only** | No code changes | `doc-writer` → the user approves a new or reworked page | All except 12 and 13 |

- **Checks:** `architecture-reviewer`, `security-reviewer` and `test-writer` in parallel, then fixes, the migration if there is one, and the final checks.
- **In any track, if needed:** `researcher` for open questions, and `doc-writer` at the end.
- **Bugfix has no plan:**
  - Give every agent the bug, its cause and the expected behavior instead, and say that there is no plan, so that nobody reports it as missing.
  - `plan-verifier` can't work without a plan. The proof is a test that covers the bug and passes.
  - If the fix needs a contract change, a migration or several packages, switch to Direct.

### Steps

The main session runs these steps and passes everything on: agents don't talk to each other or ask the user directly.

1. **Clarify and research, if needed:**
   - If the goal is rough, the main session asks the user one question at a time, with 2-3 options where possible. Before the first question, it says in 2-3 sentences what already exists and what is missing. It stops once the goal, its limits and what is left out are clear. It never asks what the code or specs already answer.
   - `researcher` answers open questions. Its report can go into the next request.
2. **Compare, if needed:** `brainstorm`, when there are several real ways and a wrong choice is hard to undo. Skip it when the user already chose, an existing pattern clearly applies, the change is small or a bug has a known cause. Show the user the full report. If it returns questions, pass them to the user and send the answers back to the same agent. If it returns "Needs research", run `researcher` and continue the same agent. If the user rejects every option, send their reason back to the same agent.
3. **Plan:** give `planner` the full brainstorm report, if there is one, followed by the user's choice in the user's own words, without summarizing either. The user approves the plan or asks for changes. For a large feature, `planner` first returns the requirements for approval, then writes the plan. Keep the user's corrections word for word, because `plan-verifier` needs them together with the original request.
4. **Start snapshot:** before the first `implementer`, run `node .claude/skills/pr-self-review/scripts/review.mjs plan` and keep the snapshot ID. Later diffs start from it, so they show only this build.
5. **Build:** one `implementer` per task, in parallel only where the plan allows it. If one returns "Blocked", see "When something is found".
6. **Prepare the review package,** once, as described below.
7. **Review and test, in parallel:** `architecture-reviewer`, `security-reviewer` and `test-writer`. Skip `security-reviewer` only when the change has nothing but tests, `client/messages/` or Markdown that doesn't instruct agents. `.claude/`, `AGENTS.md` and `CLAUDE.md` files do, so they are always reviewed. The one exception is the "Use when" line that `doc-writer` adds in step 12: the user approves it with the draft.
8. **Check what the test writer changed,** after each of its runs: run `review.mjs plan` again, then `git diff --name-only <snapshot from before the run> <new snapshot>`. Only test paths may appear. For the first run, the earlier snapshot is the one from the review package.
9. **Fix,** if something was found.
10. **Finish:** the migration if there is one, then the final checks. Go on only when they pass.
11. **Verify:** `plan-verifier`. Show the user the whole report.
12. **Document, if needed:** `doc-writer`, for a new or reworked page. Show the user each draft in full, and continue the same agent once they approve.
13. **Wrap up:** `engineering-insights` in the main session. When you write the PR description, name the plan and the changed specs by their full path, and link the issue or ticket. The user runs `/pr-self-review` before opening a PR. If it finds something critical, see "When something is found".

### The review package

1. Run `node .claude/skills/pr-self-review/scripts/review.mjs plan`. Keep the whole output: the snapshot ID, the changed files and any secret files by name.
2. Run `git diff --name-only <start snapshot> <snapshot>` for the list of changed files. Save `git diff <start snapshot> <snapshot>`, with the exclusions the script prints, to a scratchpad file. The script's own list and diff start from `main`, so they include earlier work.
3. Add the plan's path, if there is one, and the implementers' "For the reviewers".

Added when needed:

- **For `architecture-reviewer`:** the output and exit code of `pnpm check:layers` in `server/`, when files in `server/` or `reviewer-core/` changed. Never run `check:layers:update` for it. When `server/dependency-cruiser/known-layer-violations.json` changed, also save `git diff <start snapshot> <snapshot> -- server/dependency-cruiser/known-layer-violations.json` to a second file, because the main diff leaves it out.
- **For `security-reviewer`,** when a `package.json` or lockfile changed: `git diff <start snapshot> <snapshot> -- <lockfile>` in a second file, and the `pnpm audit` or `npm audit` output of that package.

### When something is found

Wait until all parallel agents finish.

| Result | Next step |
| --- | --- |
| A bug or a critical finding | Merge findings about the same code. Send each to `implementer` once, with the plan's path, the task ID and the finding. Then `test-writer` runs its tests again, and both reviewers continue with a new review package that covers only the fix: use the snapshot from before the fix as its start, and include what "Added when needed" lists. The one that raised a finding also checks that it is gone. Step 7 says when to skip `security-reviewer` |
| Warnings and suggestions | The user decides |
| A real secret | The user revokes it. Removing it from the code isn't enough |
| "Needs a break check" or "Needs verification" | The main session does the check after the parallel step. A test that doesn't fail when it should goes back to `test-writer` |
| "Incomplete" from a reviewer | The main session gives the missing input to the same reviewer |
| "Production changes needed" | `implementer` makes the change, then continue the same `test-writer`. Both reviewers check it like any other fix |
| "Gaps in the requirements" | The user decides what should happen, then continue the same `test-writer`. Keep the answer for `plan-verifier`, with the other corrections |
| "Blocked" or "Partly done" | If the plan is the problem, see the last row. Otherwise the main session supplies what the report asks for, or asks the user, then continues the same agent |
| A final check fails | Don't start `plan-verifier`. `implementer` fixes the code, or `test-writer` a wrong test. Both reviewers check a fix in production code, then run the final checks again |
| `NOT MET` or `PARTLY MET` | `implementer`, or `test-writer` for a missing test. Run the affected checks again, have both reviewers check a fix in production code, then continue the same verifier |
| `CANNOT VERIFY` | The main session or the user does the check the row names. If the item can be read in two ways, the user chooses, then continue the same verifier |
| "Not decided in the plan" | The user decides |
| A critical finding from `/pr-self-review` | `implementer`, then the final checks again. The user runs `/pr-self-review` again |
| The plan itself is wrong | `planner`, and the user approves the change. Then start the task again |

After two fix rounds for the same problem, stop and ask the user.

### Who decides what before the build

- **`researcher`:** outside facts, and option tables with evidence. No project decision.
- **`brainstorm`:** which approach, by which criteria, and why the others lost.
- **`planner`:** behavior, states, errors, limits, contracts and tasks.

### Who reports what in a review

The architecture reviewer owns where code lives, what it depends on, and the project's structural rules. The security reviewer owns what an attacker gains.

| Problem | Owner | The other one reports it only if |
| --- | --- | --- |
| Query without workspace scoping | architecture | security traces an attacker who gets the data |
| `process.env` or `fetch` in inner code | architecture | a secret leaks, or an attacker controls the URL |
| Contract changed in one copy only | architecture | never |
| Existing migration edited or deleted | architecture | never |
| Half-saved writes, a hand-built error response or a broken engine invariant, except the prompt-injection one | architecture | never |
| Route without a zod schema | security | never |
| Weaker Host/Origin guard, CORS, bind address or ports | security | never |
| Untrusted text in a prompt, or use of model output | security | never |
| Missing rate limit on LLM or GitHub calls | security | never |
| Raw provider errors sent to the client | security | architecture finds an SDK type in inner code |

A reviewer that sees something in the other's area adds one line under "For the other reviewer", without a severity.

Neither reviews React hooks, query performance or general correctness. `/pr-self-review` does, before the PR.

## Permissions

| Agent | Tools | Limits set by instructions |
| --- | --- | --- |
| `researcher` | `Read`, `Bash`, `WebSearch`, `WebFetch` | `Bash` only reads, or runs existing checks |
| `brainstorm` | `Read`, `Grep`, `Glob` | Searches only source and docs folders |
| `planner` | `Read`, `Grep`, `Glob`, `Write` | Writes only its plan in `docs/plans/` |
| `implementer` | `Read`, `Edit`, `Write`, `Bash` | Changes only the files its task owns. Git is read-only, and it never migrates or seeds the database |
| `architecture-reviewer` | `Read`, `Grep`, `Glob` | Searches only source folders |
| `security-reviewer` | `Read`, `Grep`, `Glob` | Searches only source folders, and never repeats a secret |
| `test-writer` | `Read`, `Edit`, `Write`, `Bash` | Changes only test files, also through `Bash`. Git is read-only. It installs nothing and never starts the app, migrates or seeds |
| `plan-verifier` | `Read`, `Bash` | Changes no file, and nothing in git, the database or GitHub. Never installs or starts the app |
| `doc-writer` | `Read`, `Edit`, `Write`, `Bash` | Writes documentation and drafts only, never code. `Bash` only reads and checks diagrams |

- **Enforced by the tool lists:** `brainstorm` and both reviewers can't write files or run commands.
- **Partly enforced for `test-writer`:** a [hook](test-writer.md) refuses `Edit` and `Write` outside test paths. It also refuses them if the hook itself fails. It covers only those two tools, and only in a trusted folder. Changes through `Bash` are found by comparing the changed files after the run.
- **Partly enforced for secrets:** [`.claude/settings.json`](../settings.json) denies `Read` on secret files. It covers `Grep` and `Glob` only as a best effort ([Permissions](https://code.claude.com/docs/en/permissions)), and `Bash` only partly, so the agents are also told not to read them.
- **Partly enforced for the database volume:** the same file denies `docker compose down -v` and `--volumes`, for the main session too. Another spelling, such as `docker compose -f <file> down -v`, isn't covered.
- **Partly enforced for git:** the same file denies `git commit`, `push`, `stash`, `reset`, `restore` and `clean`, for the main session too. `git checkout` and `git switch` stay allowed, because the main session may need them, so for the agents they are only a written rule. Another spelling may get through.
- **Not enforced:** the other limits in the last column. That includes the rest of `plan-verifier`'s, which has `Bash`, and of `doc-writer`'s, which has `Edit`, `Write` and `Bash`. After a run, `git status` shows stray files, but not commits or database changes.

## Adding or changing an agent

1. Create `<name>.md` in this folder with at least `name` and `description`. The main session uses the description to choose the agent, so say when to use it and what to give it.
2. Give it only the tools it needs. Don't list `Grep` and `Glob` together with `Bash`: on macOS and Linux they then have no effect, and the agent searches through `Bash`.
3. Don't preload a skill that has `disable-model-invocation: true`, such as `pr-self-review`. It won't load.
4. Update this map, also when an agent's model, effort, tools, input or output changes.
