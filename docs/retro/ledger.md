# Workflow retro ledger

Written by `/workflow-retro`. It shows how multi-agent runs change over time. Facts about the code are in each package's `INSIGHTS.md`.

## Runs

Costs are estimates. A quick run covers only one chat of a build, so compare it only with other quick runs. `?` means not known.

| Date | Run | Track | Mode | Chats | Agents | Follow-ups | Fix rounds | Tokens | Cost | Findings fixed / raised | Main lesson |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-30 | `2026-12-29-project-context` | Default | Deep | 3 | 55 | 56 | 5 | 394.4M | $179.67 (Claude Code: $196.72) | 58 / 88 | Building was cheap and right the first time ($8.24 for 10 tasks). The five fix rounds cost $32.38 without the main chat |

## Recommendations

| ID | Since | Change | Evidence | Seen | Status |
| --- | --- | --- | --- | --- | --- |
| R1 | 2026-12-30 | `.claude/agents/README.md`, "Rechecks": from the second recheck on, suggest "leave" for a rare case that an earlier fix caused, unless it is critical or `important`. It goes to "Known limits" or the backlog | Project Context: findings 54 → 68 → 75 → 79 are one chain. Round 5 took back a change of round 4 and cost $2.41 without the main chat | 1 | applied |
| R2 | 2026-12-30 | `.claude/agents/plan-verifier.md`, "Items": a decision that the spec or the plan already contains, and a fixed finding that a recheck confirmed, get no row of their own | Project Context: about 99 of 481 rows were decisions and findings, and none of them was a gap. The agent cost $9.51, the most of all | 1 | open |
| R3 | 2026-12-30 | `.claude/agents/README.md`, step 4.5: collect the changes in behavior in the decisions file while the user looks at the page, and send them to `spec-creator` in one batch once the design is final, before step 5 | Project Context: 9 follow-ups and $3.71 for `spec-creator` during the look. D61 and D74 were replaced by D67 and D77 | 1 | rejected: it goes against "the spec first, on every track" |
| R4 | 2026-12-30 | `.claude/agents/README.md`, step 5: for a recheck, the `/code-review` text names the criteria that the fix touches, instead of "Read the whole spec and plan" | Project Context: 5 rechecks cost $13.36, each with 248K to 360K tokens of context, and all of them opened the 79 KB plan | 1 | applied |
| R5 | 2026-12-30 | For a plan with a migration or a breaking contract change: a second opinion from a fresh agent that hasn't seen the chat | An idea from planning the workflow, not tried yet | 1 | open: only if needed |
| R6 | 2026-12-30 | For a large spec: a fresh agent without the chat checks for contradictions and vague criteria | An idea from planning the workflow, not tried yet | 1 | open: only if needed |
| R7 | 2026-12-30 | A separate track for a one-page spec | Considered while planning the workflow | 1 | rejected: "Direct" covers it |
| R8 | 2026-12-30 | `.claude/agents/README.md`, step 4: check `.claude/` for changes before `review.mjs` runs after `implementer` | Step 2 has this check for `spec-creator`, step 4 doesn't | 1 | rejected: left as it is |
| R9 | 2026-12-30 | `.claude/agents/plan-verifier.md`: quotes around the paths in the `git show ... \| diff` command. `.claude/agents/README.md`, "File list" of the review package: add `--no-renames` | Without them, a path with a space breaks the command, and a moved file is listed only under its new name | 1 | rejected: left as it is |

## Insights

Format: `- **YYYY-MM-DD** - <agent or step>: <what happened> → <what to do>. Evidence: <run, number or finding>.`

### Agents and workflow

- **2026-12-30** - `implementer`: ten tasks of a detailed plan were built without a follow-up → keep the exact contracts, file owners and "For the test writer" in the plan. Evidence: Project Context, T1 to T10, $8.24 together.
- **2026-12-30** - design look (step 4.5): layout choices described only in text were taken back after they were built → show a screenshot of each variant before the user chooses. Evidence: Project Context, D65 → D69, D71 → D72 → D78, D95 → D96.
- **2026-12-30** - `/code-review`: it missed a bug in older code that the new feature triggers, because that code wasn't in the diff. `/pr-self-review` found it → name the older code that the feature now calls in the review text. Evidence: Project Context, finding 52.
- **2026-12-30** - `security-reviewer`: its last five runs, the rechecks of fix rounds 2 to 5 and the check of the docs, found nothing → no reason to drop them after one build, compare with the next one. Evidence: Project Context, $3.68 together.
- **2026-12-30** - whole workflow: the rules changed after the first two builds, and the effect isn't known yet → in the next feature, check whether it costs less, whether fewer design changes come after the build, and whether `/pr-self-review` finds an architecture problem from a later fix round, which `architecture-reviewer` no longer checks. Evidence: late fix rounds cost about $34 and $25, design changes after the build about $35, and the longest chat reached about 947,000 tokens.

### client

### server

- **2026-12-30** - main session: a rule about `picomatch` went into the spec after a wrong check, and had to be taken back → run such a claim with the installed version before the user approves it. Evidence: Project Context, finding 28, D102 and D103.

### reviewer-core

### e2e

### mcp-server
