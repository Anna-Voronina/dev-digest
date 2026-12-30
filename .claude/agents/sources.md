# Sources for the agents

Where the practices in the agent files come from. How the agents work together is in [`README.md`](README.md).

## Sources for `implementation-planner` and `implementer`

### From this project

- **Project rules:** the root and package `AGENTS.md` files, `docs/`, `specs/` and `INSIGHTS.md`. `TESTING.md` tells `implementation-planner` which suite a test belongs to.
- **Skills:** both agents load the same seven [skills](../skills/README.md), so plans and code follow the same rules. They read `security` and `postgresql-table-design` only when a task needs them.
- **Skill for each file:** [`skill-map.mjs`](../skills/pr-self-review/scripts/skill-map.mjs), also used by `/pr-self-review`.
- **Team decisions:** one `implementer` for backend and UI, committed plans, tests written by a different agent than the code, a stop for the user after every step, tests only after the reviews, and the code style. The user chooses before each plan whether several implementers build it or one. A bigger bug fix or refactoring without new behavior is planned from approved points, without a spec. No worktrees: implementers share the current branch, and file ownership keeps parallel tasks apart.

### From official Anthropic guides

| Practice | Source | In `implementation-planner.md` | In `implementer.md` |
| --- | --- | --- | --- |
| One job and only the tools it needs | [Subagents](https://code.claude.com/docs/en/sub-agents) | `tools`, "Rules" | `tools`, "Rules" |
| Skills load in full, but their linked files don't | [Subagents](https://code.claude.com/docs/en/sub-agents), [Skill authoring](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices) | `skills`, "Steps" | `skills`, "Skills" |
| Numbered steps and exact templates | [Skill authoring](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices) | "Steps", "Plan format" | "Steps", "Report format" |
| Subagents can't ask the user | [Subagents](https://code.claude.com/docs/en/sub-agents) | "Requirements review" | "Stop and report" |
| A written definition of done, checked with evidence | [Best practices](https://code.claude.com/docs/en/best-practices) | "Done when" in the plan | "Checks", "Report format" |
| Work is handed over as a file | [Multi-agent research](https://www.anthropic.com/engineering/multi-agent-research-system) | "Steps" | "Steps" |
| One feature at a time | [Long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) | "Splitting into tasks" | `description` |
| Parallel workers own different files | [Agent teams](https://code.claude.com/docs/en/agent-teams) | "Splitting into tasks" | "Rules" |

## Sources for `spec-creator`

All links opened on 2026-12-29, and each page supports its practice.

| Practice | Source | In `spec-creator.md` |
| --- | --- | --- |
| Criteria in five sentence patterns and their combination | [EARS](https://alistairmavin.com/ears/) | "Acceptance criteria" |
| What, not how, and open points marked instead of guessed | [Spec Kit](https://github.com/github/spec-kit/blob/main/spec-driven.md) | "Rules", "What belongs in a spec" |
| The spec stays after the build and changes with the feature | [Three SDD tools](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html), "spec-anchored" | "Updating an existing spec" |
| The user is interviewed before the spec is written | [Best practices](https://code.claude.com/docs/en/best-practices) | "Steps", "Questions" |
| Questions go through the main session, because subagents can't ask the user | [Subagents](https://code.claude.com/docs/en/sub-agents) | "Answer format" |

**Team decisions:**

- **Questions:** six fixed categories, from data and loading to edge cases. The main session starts any research.
- **Spec format:** in English, 1-3 pages, with fixed sections, a status and a changelog. Optional sections are left out when empty. Each input is labeled as reused, calculated by code, a new model call or user input.
- **Criteria:** their IDs never change. The plan, the tests and the verification refer to them by ID.
- **Tests:** expected results come from the spec, not from the code.
- **Files:** dates in the names instead of numbers. A hook limits the folders the agent may write to.
- **From the course example:** accepted edge cases and `Edit` for changes come from its [`spec-creator`](https://github.com/ai-agentic-engineering-neo/dev-digest/blob/lesson-5-lab/sdd-finish/.claude/agents/spec-creator.md).

## Sources for the order of steps

From the saved runs of five features, Safe errors to Blast Radius:

- **Bug review before the tests:** the two reviewers don't look for ordinary bugs, and `/pr-self-review` found them only after the tests. Tested on the code from before those reviews, `/code-review` found both known bugs in Smart Diff and 3 of the 7 known warnings in Blast Radius. It also found bugs that `/pr-self-review` had missed. So there is no bug reviewer of our own, and `/pr-self-review` stays for the rest. The text it gets now, with the spec and the plan, is untested.
- **Early check by `plan-verifier`:** the main gaps it found at the end were already visible at the first review.
- **The user looks at the page before the reviews:** later design changes led to more reviews and tests.
- **Build in a new chat:** the main chat was the biggest cost, mostly from reading its own history again.
- **A new reviewer after a long wait:** continuing an old one costs much more then. The cost of a new one is untested.
- **"Done when" stays in the final check:** otherwise only the implementer checks it.

From the first two builds with this order, the re-sync fix and Project Context in December 2026. Costs are estimates:

- **Fix or backlog after `/pr-self-review`:** the fix rounds after it cost about $34 and $25, mostly for small findings.
- **Design images in the plan, and a comparison before the user looks:** the builders hardly opened the design, and the changes after the build cost about $35.
- **More new chats:** the longest chat reached about 947,000 tokens. A new one before step 7 or step 8 would have saved about $9 each time.
- **"Known limits" at the same stop:** accepted cases came back as findings, or reached the spec only in step 8.
- **Fewer rechecks by `architecture-reviewer`:** after the first fix round, it found almost nothing that `/code-review` didn't find too.
- **Bug review stays with `/code-review`:** it alone found 16 points in the two first reviews. `/pr-self-review` then found two or three small bugs that it had missed.

## Sources for the other agents

Collected while planning these agents. All links opened on 2026-12-25, but whether each page supports its practice wasn't checked again. The plan for these agents is in [`docs/plans/`](../../docs/plans/2026-12-25-pipeline-agents.md).

| Practice | Source | Agent |
| --- | --- | --- |
| Criteria before options, then a small set of real ones | [MADR template](https://raw.githubusercontent.com/adr/madr/main/template/adr-template.md), [How to create ADRs](https://ozimmer.ch/practices/2023/04/03/ADRCreation.html). Untested: that writing criteria first makes a model fairer | `brainstorm` |
| Always compare the smallest option | [The Green Book](https://www.gov.uk/government/publications/the-green-book-appraisal-and-evaluation-in-central-government/the-green-book-2026) | `brainstorm` |
| List ideas briefly before judging, in one agent | [Idea diversity](https://arxiv.org/abs/2602.20408), [Multi-agent research](https://www.anthropic.com/engineering/multi-agent-research-system). The studies cover product ideas, not software design | `brainstorm` |
| Effort depends on how hard the choice is to undo | [Amazon's 2016 letter](https://www.aboutamazon.com/news/company-news/2016-letter-to-shareholders) | `brainstorm` |
| An agent, not a dialogue, because subagents can't ask the user | [Subagents](https://code.claude.com/docs/en/sub-agents) | `brainstorm` |
| No `Bash`, so "no write access" is enforced | [Best practices](https://code.claude.com/docs/en/best-practices), [Subagents](https://code.claude.com/docs/en/sub-agents) | both reviewers |
| A finding quotes a written rule | [Customize Code Review](https://code.claude.com/docs/en/code-review-customize), [Google's review standard](https://google.github.io/eng-practices/review/reviewer/standard.html) | `architecture-reviewer` |
| A finding needs a traced path | [Anthropic's security-review command](https://raw.githubusercontent.com/anthropics/claude-code-security-review/main/.claude/commands/security-review.md) | `security-reviewer` |
| Our own exclusion list | the same command, [OWASP on prompt injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/), [OWASP on output handling](https://genai.owasp.org/llmrisk/llm052025-improper-output-handling/) | `security-reviewer` |
| One severity scale, with confidence kept separate | [`pr-self-review`](../skills/pr-self-review/SKILL.md), [CVSS guide](https://www.first.org/cvss/v4.0/user-guide) | `security-reviewer` |
| Open every guard instead of trusting its name | [Adversarial comments](https://arxiv.org/abs/2607.24964), [What the model cannot see](https://arxiv.org/abs/2612.00086). Preprints, read as abstracts | `security-reviewer` |
| A leaked secret is masked, then revoked | [OWASP Secrets Management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) | `security-reviewer` |
| Expected results come from requirements | [LLM test oracles](https://arxiv.org/abs/2410.21136). A Java study: that requirements-first fixes it is an inference | `test-writer` |
| "Bug found" is an allowed result | [ImpossibleBench](https://arxiv.org/html/2510.20270v1). Only an analogy: it studies implementers | `test-writer` |
| A one-line hook for the allowed paths | [Subagents](https://code.claude.com/docs/en/sub-agents), [Hooks](https://code.claude.com/docs/en/hooks), [Permissions](https://code.claude.com/docs/en/permissions) | `spec-creator`, `implementation-planner`, `test-writer`, `doc-writer` |
| The red check never touches production code | Our own proposal, untested. [`server/INSIGHTS.md`](../../server/INSIGHTS.md) (2026-12-20) also warns about copying the repo | `test-writer` |
| List every item before reading code, then one verdict each | [NASA verification matrix](https://www.nasa.gov/reference/appendix-d-requirements-verification-matrix/), [Spec Kit converge](https://raw.githubusercontent.com/github/spec-kit/main/templates/commands/converge.md) | `plan-verifier` |
| A "can't verify" verdict, and the implementer's report isn't evidence | [Evals for agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents), [Harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps) | `plan-verifier` |
| No suggested fixes | [LLMs as code reviewers](https://arxiv.org/html/2603.00539v1). A preprint | `plan-verifier` |
| Docs follow the repo's `docs/` and `specs/` split, one purpose per page | [`AGENTS.md`](../../AGENTS.md) "Conventions", [Diátaxis](https://diataxis.fr/how-to-use-diataxis/), [Google's docs guide](https://google.github.io/styleguide/docguide/best_practices.html) | `doc-writer` |
