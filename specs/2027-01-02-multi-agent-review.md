# Spec: Multi-Agent Review

- **Spec ID:** 2027-01-02-multi-agent-review
- **Status:** approved
- **Packages:** `client`, `server`
- **Supersedes:**
  - [Run cost tracking](run-cost-tracking.md#rules), only "PR cost = the total of all completed runs on the PR": now of all completed local runs (AC-65)
  - [Pull request list](../server/specs/pr-list.md#columns), only which reviews SCORE and FINDINGS count: now only local ones (AC-66)
  - [PR Brief](2026-12-30-pr-brief.md#overview-tab), only AC-6 "the PR's newest review": now the newest local one (AC-66)
  - [Agent runs tab](../client/specs/agent-runs-tab.md#known-problems), only the known problem "The trace panel isn't live" (AC-60)

## Problem and user

One PR can have security risks, broken API contracts and plain bugs at the same time. A reviewer can already run several agents on it, but they run one after another, and their results stand in separate lists. The reviewer has to find out alone which findings are about the same problem, where the agents disagree, and what the review cost.

## Goals and non-goals

- **Goal:** pick a PR and several agents, see the expected time and cost, and run the agents in parallel.
- **Goal:** watch the status of each agent live, and open its log.
- **Goal:** compare the results: findings about the same place are grouped, with every author and original text, and disagreements are visible.
- **Goal:** read the tokens, cost and time of a run with one agent and of one with three, to compare them by hand.
- **Non-goal:** a feature that compares two runs.
- **Non-goal:** Learn and Turn into eval case. Only their disabled buttons are shown (AC-45).
- **Non-goal:** Compose Review and Reply to author.
- **Non-goal:** new content in the run trace. Its log already has the tokens of each prompt part, the cost of each model call, and every finding that the line check dropped, with the reason.
- **Non-goal:** reasons why an agent didn't flag something, because they would need another model call.
- **Non-goal:** a color or icon that belongs to an agent.
- **Non-goal:** running only the failed agents again.
- **Non-goal:** showing how many findings the [scope filter](../reviewer-core/specs/review-output.md#scope-filter) hid.
- **Non-goal:** Export to CI, which has its own spec.

## User stories

- As a reviewer, I want to choose the agents on the PR page or on a page of its own, so that I run only those that fit the PR.
- As the user who pays, I want an estimate before I start, and limits and a Cancel button after that, so that a run doesn't cost more than I expect.
- As a reviewer, I want to see each agent's status and log while it works, so that I know what is going on.
- As a reviewer, I want one failed agent to leave the others alone, so that I don't lose their results.
- As a reviewer, I want similar findings in one group with each agent's verdict, so that duplicates don't bother me and disagreements stand out.
- As a reviewer, I want to accept or dismiss findings where I compare them, so that I don't have to change pages.
- As the author of a later feature, I want to know which agent made a finding, so that I can build statistics on it.

## Terms

- **Multi-agent run:** one start of a list of agents on one PR. It is the parent of one run per agent.
- **Active:** at least one of its agents is queued or running.
- **Finished agent:** an agent with the status done.
- **Local run:** a run that DevDigest started itself, not one that came from CI.

## Acceptance criteria

### Run Review menu on the PR page

- **AC-1:** The Run Review menu shall list only the enabled agents, each with a checkbox, its name and its estimated time (AC-17, AC-18). It replaces the menu with "Run all enabled agents" and one entry per agent.
- **AC-2:** WHEN the user opens the PR page, all agents of the menu shall be checked. The menu shall stay open while the user checks and unchecks agents.
- **AC-3:** The link next to "Pick agents to run" shall read "Clear" and uncheck all agents WHILE all are checked, and otherwise read "Select all" and check all.
- **AC-4:** The button of the menu shall read "Select an agent" and be disabled with no checked agent, "Run <agent>" with one, and "Run multi-agent review (N)" with several.
- **AC-5:** WHEN the user starts one agent from the menu, the PR page shall start a single run without a multi-agent run, and show its Agent runs tab, as today.
- **AC-6:** WHEN the user starts several agents from the menu, the PR page shall start a multi-agent run and open its results page.
- **AC-7:** The menu shall keep today's warning for merged and closed PRs, which can still be reviewed, and "Configure agents…", which opens the Agents page.

### Configure run

- **AC-8:** The sidebar shall have a group "GLOBAL" with the item "Multi-Agent Review", which opens Configure run.
- **AC-9:** Configure run shall offer the open PRs of the current repository as "#<number> · <title>", also those with the status "Stale", but no merged or closed ones, except the one of AC-15.
- **AC-10:** WHILE no PR is chosen, Configure run shall show "Pick a pull request first" with "Choose which PR to review above, then select the agents to run on it." instead of the agents, and no total estimate.
- **AC-11:** WHEN the user chooses a PR, Configure run shall show a card for each enabled agent with a checkbox, name, description and estimated time and cost. All cards shall be checked. An agent without a description has none on its card.
- **AC-12:** The link next to "Agents to run" shall read "Clear all" WHILE all agents are checked, and otherwise "Select all".
- **AC-13:** The run button shall be disabled without a PR or without a checked agent. It shall read "Select agents" with no checked agent, "Run 1 agent" with one, and "Run multi-agent review (N)" with several.
- **AC-14:** WHEN the user presses the run button, Configure run shall start a multi-agent run and open its results page, also with one agent.
- **AC-15:** WHEN the user presses "Configure run" on a results page, Configure run shall open with the PR and the agents of that run chosen. Agents that are disabled or deleted by now are left out. A PR that is merged or closed by now stays chosen, with the warning of AC-7.
- **AC-16:** WHERE the chosen PR has multi-agent runs, Configure run shall list the latest 5 as links to their results pages, the newest first. Each link shows the date and time, the number of agents, and "running" for an active run, "cancelled" for an ended one with at least one cancelled agent, and otherwise "finished".
- **AC-78:** IF no agent is enabled, THEN Configure run shall show "No agents enabled" with the button "Go to Agents" instead of the agents, and the menu shall show "No agents enabled" above "Configure agents…". IF the repository has no open PR, THEN Configure run shall show "No open pull requests" instead of the PRs.
- **AC-91:** IF the PRs can't be loaded, THEN Configure run shall show an error with the button "Try again" instead of the PRs. IF the agents can't be loaded, THEN Configure run and the menu shall show such an error instead of the agents.
- **AC-92:** IF the latest runs of the chosen PR can't be loaded, THEN only their list shall show an error with the button "Try again", and the run can still be started.

### Estimates

- **AC-17:** The server shall estimate an agent's time and cost as the median of its last 10 finished local runs, on any PR, with the provider and model that the agent has now. An even number of runs has the middle of the two middle values. Runs with an unknown cost count only for the time.
- **AC-18:** IF an agent has no such run, THEN its place for the estimate shall say "no history". An agent with a known time but no known cost shows "—" as its cost.
- **AC-19:** WHILE a PR and at least one agent are chosen, Configure run shall show the total next to the run button as "≈ 8.2s · $0.20 · parallel fan-out": the time of the slowest checked agent, also with more than 5 agents (see [Known limits](#known-limits)), and the sum of the costs of all checked agents.
- **AC-79:** WHERE checked agents have no history, the total shall be that of the others, followed by "1 agent without history" or "N agents without history". IF no checked agent has a history, THEN only this note shall stand there. Agents with a known time but no known cost are named in the same way, as "1 agent without a known cost" or "N agents without a known cost". IF no cost is known, THEN "—" shall stand in its place.
- **AC-93:** IF only the estimates can't be loaded, THEN Configure run and the menu shall show "—" in their place, also in the place of the total and without the notes of AC-79, and the run can still be started.

### Starting and limits

- **AC-20:** The route that starts a review shall also accept a list of agents, `agentIds`. Only such a request creates a multi-agent run, and its answer names that run, as `multi_agent_run_id`, and every agent's run. Requests for one agent or for all enabled agents shall work as before and create none.
- **AC-21:** IF the list has more than 10 agents, THEN the server shall refuse the request and start nothing. Configure run and the menu shall disable their button and say "Choose at most 10 agents." A request for all enabled agents has no such limit.
- **AC-22:** The server shall run at most 5 agents of one start at the same time, for every kind of start. WHEN one of them ends, the next agent in the order of the start shall begin. Several starts, also on different PRs, aren't limited together.
- **AC-23:** IF a multi-agent run is active on the PR, THEN the server shall refuse another list of agents for this PR with status 409, start nothing and name the active run. This also holds for two requests at the same moment. Requests for one agent or for all enabled agents stay allowed.
- **AC-24:** WHEN a start is refused by AC-23, the page that sent it shall say "A multi-agent review of this PR is already running." with the link "Open it" to its results page.
- **AC-25:** The server shall refresh the PR, prepare the intent and load the diff once per start and share them with all its agents, as [today](../server/docs/review-run-lifecycle.md#steps).
- **AC-26:** IF an agent fails, THEN the other agents of the run shall still run and keep their results.
- **AC-27:** IF the diff can't be loaded, THEN all agents of the run shall end as failed with this reason.
- **AC-28:** IF the list is empty, or has an unknown, disabled or repeated agent, THEN the server shall refuse the whole request and start nothing, so that the user never pays for another set than the chosen one. The page that sent it shall show the reason.

- **AC-77:** IF more than 10 starts a minute are requested, of any kind, THEN the server shall answer 429 and start nothing, as today.

### Live status

- **AC-29:** The results page shall show the status of every agent as a word: queued, running, done, failed or cancelled. An agent is queued from the start of the run until its own review begins, also during the shared preparation (AC-25).
- **AC-30:** WHILE the run is active, the results page shall read the state of all agents every 3 seconds. It shall not open a live connection for this.
- **AC-31:** WHEN an agent ends, the page shall show its result at the next reading, while the others still work.
- **AC-32:** WHEN the page is reloaded or opened in a second tab, it shall show the state that the server has, whether the run is active or not.
- **AC-33:** WHERE an agent failed, its column and tab shall show the reason that was saved.
- **AC-34:** All existing answers of the API shall keep reporting a queued agent as `running`. Only the new route for reading a multi-agent run tells queued and running apart. So the MCP server works as before.
- **AC-35:** IF reading the state fails, THEN the page shall keep what it shows and try again. IF there is nothing to show yet, THEN it shall show an error with the button "Try again".
- **AC-36:** IF the API stops during a run, THEN the agents that hadn't ended shall show as failed after its next start, and those that were done shall keep their results. In the place of the reason, the results page shall show "Stopped before it finished, probably because the app was restarted.", and as the time of the whole run "—", because nobody knows when it ended.

### Cancel

- **AC-37:** WHILE the run is active, the results page shall have one button "Cancel" for the whole run.
- **AC-38:** WHEN the user presses it, the server shall cancel all agents that are queued or running. A queued agent shall never start, and a running one shall stop before its next step, except as [Known limits](#known-limits) says. Finished agents keep their results.
- **AC-39:** IF a run was cancelled, THEN its status shall stay cancelled and no review shall be saved for it. This holds for every run, so also for the Cancel button on the PR page.
- **AC-40:** IF a run or multi-agent run that is to be cancelled is unknown or belongs to another workspace, THEN the server shall answer 404 and change nothing.

### Results page

- **AC-41:** The header shall show "Configure run", the PR's number and title, the number of agents, the time of the whole run, its cost (all three as AC-80 says), and a switch between "Columns" and "Tabs". Columns is shown first, unless the address names another view (AC-81).
- **AC-95:** The PR's title in the header shall be a link to its PR page.
- **AC-42:** WHEN the run has ended, the time in the header shall be the real time from the start of the run until its last agent ended, with the shared preparation and the waiting of queued agents, except in the case of AC-36.
- **AC-43:** The cost in the header shall be the sum of the known costs of the agents. WHERE at least one cost is unknown, which includes failed and cancelled agents, the header shall mark the sum as a minimum, such as "at least $0.20". An agent that hasn't ended yet doesn't count as unknown. IF no cost is known, THEN the header shall show "—". The cost of the intent call [isn't included](run-cost-tracking.md#rules).
- **AC-80:** WHILE the run is active, the header shall show how many agents have ended, such as "3 of 4 agents finished", the time since the start and the cost so far. Only in this text, "finished" counts every agent that has ended: done, failed or cancelled. Everywhere else, a finished agent is one with the status done, as [Terms](#terms) says. WHEN the run has ended, the header shall show the number of agents. In both cases, it also names how many failed and how many were cancelled, if there are any, such as "3 of 4 agents finished · 1 failed".
- **AC-44:** Columns shall show one column per agent, in the order of the start, with its status, name, score, time, cost, tokens, findings, number of findings and "View trace". Each finding has its severity, title, file and first line. A value that doesn't exist yet or is unknown is "—". The page scrolls sideways WHERE the columns don't fit.
- **AC-45:** Tabs shall show one tab per agent, in the same order, with its name, and its score or else its status. The open tab has the agent's score, summary, time, cost, tokens, status, "View trace" and its findings. Each finding shows its severity, category, title, file with lines and confidence. Opened, it also shows its explanation, the suggested fix, and the buttons "Accept", "Dismiss", "Learn" and "Turn into eval case". The first finding starts open, except in the case of AC-94. "Learn" and "Turn into eval case" shall be disabled, with the explanations "Coming later: save this finding as a lesson for future reviews." and "Coming later: create an eval case from this finding."
- **AC-94:** WHEN the user presses a finding in Columns or in "Where agents disagree", with the mouse or the keyboard, the page shall open Tabs with the tab of its agent and this finding opened instead of the first one, scroll to it and move the focus there. This also holds for a dismissed finding and for the titles under "other finding here" (AC-55). The address holds the view and the tab as AC-81 says, but not the finding.
- **AC-46:** WHEN the user accepts or dismisses a finding, the page shall show the new state in Tabs, Columns and "Where agents disagree". It is the same decision as on the PR page, so that page shows it too.
- **AC-47:** Findings shall be sorted by severity, the most severe first. Dismissed findings stay in the list, marked as dismissed, and count in the number of findings.
- **AC-48:** WHERE a finished agent found nothing, its column and tab shall show "No findings."
- **AC-49:** All agents shall have the same icon. Their colors follow the position in the run: violet, cyan, pink, indigo, slate, and then from the start again. The name shall always stand next to the color.
- **AC-81:** The address of the results page shall hold the view, the open tab and the open sidebar, so that a reload shows the same. The switch "Show only conflicts" isn't part of it.
- **AC-82:** File links of findings shall point to the PR's newest commit, as on the PR page, except as [Known limits](#known-limits) says.
- **AC-83:** The results page shall have no keyboard shortcuts for findings, because those of the PR page have a [known problem](../client/specs/agent-runs-tab.md#known-problems).

### Where agents disagree

- **AC-50:** The server shall group the findings of the run's finished agents WHEN the run is read, by a fixed rule, without a model call and without saving the groups.
- **AC-51:** Two findings, also of the same agent, shall belong together when they are in the same file, their line ranges share at least one line, and they have either the same category or at least 2 different words of their titles in common. Words are split at every character that isn't a letter or digit and compared without case. Words under 3 characters and these common words don't count: the, and, for, with, without, from, into, that, this, are, not, can, may, has, have, when, missing, should, does, use, used, using.
- **AC-52:** IF a finding belongs together with two others, THEN all of them shall form one group, also when those two don't share a line. A finding that belongs to no other one is a group of its own.
- **AC-53:** The block "Where agents disagree" shall show every group below the columns and below the tabs, with its file, lines, title and every agent of the run. No agent that wasn't part of the run appears.
- **AC-84:** A group shall have the title of its most severe finding. If there are several, the most confident one counts, and then the agent that comes first in the run. Its lines go from the first to the last line of all its findings. The groups shall be sorted by file and then by line.
- **AC-85:** WHERE the run has only one agent, the block shall not be shown.
- **AC-54:** WHERE an agent has findings in the group, the block shall show all of them for this agent, each with its own severity and title. No finding loses its author or original text.
- **AC-55:** WHERE an agent is finished and has no finding in the group, but at least one other in the same file that shares a line with the group, the block shall show "other finding here" with the titles of all these findings. A finding shares a line with the group only if it shares one with at least one finding of the group, not with a gap between them.
- **AC-56:** The block shall show "did not flag" only for a finished agent without any finding in the same file that shares a line with the group, as AC-55 defines it, except as [Known limits](#known-limits) says. An agent that is queued, running, failed or cancelled shall show this status instead, and one without its review the text of AC-89.
- **AC-57:** A group shall count as a conflict when a finished agent has a finding in it and another finished agent has none, or when finished agents have different severities. An agent with "other finding here" has none in the group. An agent with several findings counts with its most severe one. Agents that aren't finished, or whose review was deleted, never make a conflict.
- **AC-58:** WHILE "Show only conflicts" is off, which is the start, the block shall show every group. WHILE it is on, only the conflicts. IF there are none, THEN it shall show "No conflicts so far." as long as the run is active, and "No conflicts — the agents agree on every flagged location." after its end, except in the case of AC-86.
- **AC-59:** A dismissed finding shall stay in its group, marked as dismissed. It still counts for the conflict, because the agent did flag it.
- **AC-86:** WHILE no agent of the run has a finding, the block shall show "No findings to compare yet." as long as the run is active, and "No agent flagged anything." after its end, whether "Show only conflicts" is on or off. IF the run has ended without a finished agent whose review still exists, THEN the block shall not be shown.

### Trace and live log

- **AC-60:** WHEN the user presses "View trace" in a column or in a tab, the results page shall open the same sidebar for this agent's run that the PR page opens for a run, titled "Agent run · <agent>". The results page shall not have a second version of it. It has the tabs of today: the trace with Configuration, Stats, Findings, Prompt assembly, Tool calls and Raw output, and the live log.
- **AC-61:** "View trace" shall work for every agent, whatever its status. WHERE a run has no trace, for example after a restart, the sidebar shall say "No trace available yet."
- **AC-62:** WHILE the agent is queued or running, the sidebar shall open on the live log, show the earlier lines first and then new ones as they arrive, and say "running". The sidebar on the PR page shall do the same for an active run.
- **AC-63:** WHEN the agent ends while the sidebar is open, the sidebar shall stay open, stop saying "running" and show the saved trace on its other tab.
- **AC-64:** The results page shall use a live connection only WHILE a sidebar of an active run is open, and only for this run.
- **AC-87:** The PR page's Agent runs tab shall have at most 4 live logs open at once, those of the first 4 active agents in the order of the start. WHEN one of them ends, the log of the next active agent shall follow. An open sidebar can add one of its own. The Timeline still shows the status of every agent.

### Other pages

- **AC-65:** The COST in the PR list, the Agent runs tab, the estimates and the pages of this feature shall count and show only local runs.
- **AC-66:** SCORE and FINDINGS in the PR list, the latest round and the verdict on the PR Brief card shall count only reviews of local runs. A review without a run counts as local.
- **AC-67:** Parallel agents shall not change the latest round: it stays the newest review of each agent. SCORE and the verdict on the PR Brief card keep the newest review of any agent, except as [Known limits](#known-limits) says.
- **AC-68:** The Agent runs tab shall list every agent's run of a multi-agent run, like any other local run.

### Saved data and access

- **AC-69:** The server shall save for each multi-agent run its PR, its start and its real end, and for each of its agents' runs the multi-agent run it belongs to and its position. They survive a reload and a restart.
- **AC-70:** The server shall save the agent's name with each new run WHEN it starts. The pages of this feature shall show this name, also after the agent was renamed or deleted.
- **AC-71:** IF a multi-agent run, or its PR, is unknown or belongs to another workspace, or none of its agents' runs is left, THEN the server shall answer 404, and the page shall say "This multi-agent run doesn't exist." with the button "Configure run".
- **AC-88:** WHEN an agent's run was deleted on the PR page, the results page shall no longer show this agent, and the number of agents, the cost and the groups shall no longer count it or its findings. The time of the whole run stays as AC-42 says.
- **AC-89:** WHEN an agent's review was deleted on the PR page, its column and tab shall stay with its time, cost and tokens, and say "Review deleted" instead of its findings. Its score and number of findings are "—". In every group, the agent shall show "Review deleted".
- **AC-90:** The server shall have these new routes, and none of them shall call a model or GitHub:
  - `GET /multi-agent-runs/:id` reads one multi-agent run
  - `POST /multi-agent-runs/:id/cancel` cancels a whole one
  - `GET /pulls/:id/multi-agent-runs` lists those of a PR
  - `GET /agents/run-estimates` reads the estimates of the agents
- **AC-72:** The page shall show PR titles, agent names, file paths, finding titles, summaries and error reasons as plain text. Explanations and suggested fixes follow the [rules for links in findings](../client/specs/agent-runs-tab.md#links-in-findings).
- **AC-73:** All controls of the pages and the menu shall work with the keyboard and have a name for screen readers. A status, a severity and a dismissed finding shall never be shown by color alone.

### Build

- **AC-74:** The change shall touch no part listed as "Not touched" in [Build boundaries](#build-boundaries), and shall change shared files only as that section allows.
- **AC-75:** This feature shall be merged before Export to CI, after all checks of Build boundaries have passed.
- **AC-76:** WHILE both features are built at the same time, each working copy shall use its own local database and its own ports.

## Workflow and module communication

This shows one multi-agent run from the start to the results.

```mermaid
sequenceDiagram
  participant Page as Menu or Configure run
  participant Results as Results page
  participant Server
  participant GitHub
  participant Model as Agents' models
  Page->>Server: start with a list of agents
  alt refused
    Server-->>Page: reason, and the active run if there is one
  else accepted
    Server-->>Page: multi-agent run and one run per agent
    Page->>Results: open
  end
  Server->>GitHub: refresh the PR once
  Server->>Server: prepare the intent and the diff once
  par at most 5 agents at a time
    Server->>Model: review the diff
    Model-->>Server: findings, or a failure of this agent only
  end
  loop every 3 seconds while active
    Results->>Server: read the run
    Server-->>Results: statuses, results and groups
  end
  opt View trace of an active agent
    Results->>Server: open its live log
    Server-->>Results: earlier lines, then new ones
  end
```

This shows the statuses of one agent.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: its review begins
  queued --> cancelled: Cancel
  queued --> failed: no diff, or the API stopped
  running --> done
  running --> failed: error, or the API stopped
  running --> cancelled: Cancel
  done --> [*]
  failed --> [*]
  cancelled --> [*]
```

- **client → server, start:** `POST /pulls/:id/review` with a list of agent ids, `agentIds`. The user doesn't wait for the reviews - *on failure:* nothing starts, and the page says why - AC-20, AC-21, AC-23, AC-24, AC-28
  - one agent, or all enabled agents - as before, for the MCP server and single runs - AC-20
  - `multi_agent_run_id` in the answer - missing means that the request created none - AC-20
- **client → server, new routes:** read one multi-agent run, list the multi-agent runs of a PR, cancel a whole multi-agent run, and read the estimates of the agents, at the addresses of AC-90 - *on failure:* reading one run keeps what the page shows, and a missing list of runs or missing estimates don't stop a start - AC-35, AC-40, AC-71, AC-92, AC-93
  - status - `queued` exists only here - AC-34
  - score, time, cost, tokens - `null` means not there yet or unknown, never 0 - AC-43, AC-44
  - time of the whole run - `null` after the end means that the API stopped during the run - AC-36
  - review of a finished agent - missing means that it was deleted - AC-89
  - estimate - `null` means no history, and only the cost `null` means no known cost - AC-18, AC-79
- **client → server, PRs and agents to choose from:** the routes of today - *on failure:* an error with a way to try again stands in their place, and nothing can be started without them - AC-4, AC-13, AC-91
- **client → server, live log:** `GET /runs/:id/events`, on the results page only for an open sidebar, and on the PR page's Agent runs tab for a limited number of agents - *on failure:* the log stops, and the statuses still come from reading the run - AC-30, AC-62, AC-64, AC-87
- **client → server, trace:** `GET /runs/:id/trace`, once the agent has ended - *on failure:* the sidebar says that there is no trace - AC-61, AC-63
- **client → server, Accept and Dismiss:** the routes of today - *on failure:* the finding keeps its old state, and the app shows its usual error message - AC-46
- **client → server, cancel one run:** `POST /runs/:id/cancel`, which now checks the workspace - AC-39, AC-40
- **server → GitHub:** one refresh per start - *on failure:* the saved PR is used, as [today](../server/docs/review-run-lifecycle.md#steps) - AC-25
- **server → models:** the intent once per start if it is needed, then each agent on its own - *on failure:* only this agent fails - AC-25, AC-26
- **MCP server → server:** unchanged. It starts single agents, and sees a queued agent as running - AC-20, AC-34

## Build boundaries

### New or reused

| Item of the detailed list | Here |
| --- | --- |
| Menu "Pick agents to run" on the PR page | New, replaces today's menu - AC-1 to AC-7 |
| Configure run with estimates and the total | New - AC-8 to AC-19, AC-78, AC-79, AC-91 to AC-93 |
| Parallel execution | The list says "reuse", but agents run one after another today. New: parallel, a list of agents, limits. Reused: the shared preparation and the isolation of failures - AC-20 to AC-27 |
| Multi-agent runs | New. Only an empty table exists - AC-20, AC-69, AC-90 |
| Grouping of findings | The list builds on an "existing rule", but there is none. New - AC-50 to AC-59, AC-84 to AC-86 |
| Finding attribution | Exists: finding → review → run → agent. New: the agent's name and the multi-agent run - AC-69, AC-70 |
| Results page, Columns and Tabs | New. Reused: the look of a finding, Accept and Dismiss - AC-41 to AC-49, AC-80 to AC-83, AC-88, AC-89, AC-94, AC-95 |
| Learn and Turn into eval case | New, only disabled buttons - AC-45 |
| Live log and run trace | Reused: the live log with its replay, the trace, `LiveLogStream` and `RunTraceDrawer`. New: the sidebar is live for an active run - AC-60 to AC-64, AC-87 |
| Cancel | Exists with a known problem, which is fixed here. New: cancel a whole run - AC-37 to AC-40 |

The draft contracts in `observability.ts` and the texts `column`, `conflicts`, `tabs` and `page` in `client/messages/en/runs.json` are unused scaffolding and may change.

### Owned by this feature

- The PR page: `client/src/app/repos/[repoId]/pulls/[number]/`
- The Multi-Agent Review pages and their new files in `client/`
- `server/src/modules/reviews/`, with the new logic for multi-agent runs
- The queries of the PR list in `server/src/modules/pulls/`
- `server/src/platform/sse.ts`, for the fix of Cancel (AC-39)
- The review and trace hooks in `client/src/lib/hooks/`
- The texts in `client/messages/en/runs.json` and `prReview.json`
- The new agent colors in `client/src/vendor/ui/styles.css` (AC-49)
- Its own new flows in `e2e/specs/`

### Not touched

- `server/src/modules/ci/`, which doesn't exist yet and comes with Export to CI
- `agent-runner/`
- The CI Runs page and the agent's CI tab

The rule is AC-74.

### Shared files and their owner

| Shared part | Owner and rule (AC-74) |
| --- | --- |
| `@devdigest/shared`: `server/src/vendor/shared/` and `client/src/vendor/shared/` | Changed in both copies before the two worktrees, on `anna/lesson-07/lab`. Later changes need the user's yes |
| `server/src/db/schema/` and the one new migration in `server/src/db/migrations/` | The same. For this feature, they must hold the data of AC-69 and AC-70, and whatever the plan needs to tell queued from running (AC-34) |
| Sidebar navigation: `client/src/vendor/ui/nav.ts`, its test, and `client/messages/en/shell.json` | This feature adds the group GLOBAL with its own item (AC-8). Export to CI adds its item after this feature is merged |
| `RunTraceDrawer` | This feature may move it out of the PR page's folder (AC-60). Export to CI uses it from the new place |
| Guides and notes, such as `AGENTS.md`, `README.md`, `TESTING.md`, `docs/` and the `INSIGHTS.md` files | Each feature adds only its own lines. Conflicts there are expected, and Export to CI solves them when it is updated |

### What others rely on

Export to CI reads this attribution, and the statistics per agent will later.

- **Finding → review → run:** every finding belongs to one review, and a review to the run that made it. A review without a run is older or from the seed - AC-66
- **Run → agent:** the agent's id. On a run, a missing id means that the agent was deleted. A review keeps the id of a deleted agent, as [today](../server/docs/data-model.md#what-a-delete-removes) - AC-70
- **Run → agent's name:** the name at the start of the run. A missing name means that the run is older than this feature - AC-70
- **Run → multi-agent run:** a missing value means that the run was started alone, by "all enabled agents", by the MCP server or in CI, or is older than this feature, or that its PR was deleted - AC-20, AC-69
- **Run → source:** local or CI. Only local runs count on the pages of AC-65 and AC-66, so Export to CI doesn't have to change these pages

### Merge order and checks

1. This feature is built on `anna/lesson-07/multi-agent-review` and merged first (AC-75).
2. Export to CI, on `anna/lesson-07/export-to-ci`, is updated from the new base and checked again, with the sidebar navigation as a check of its own.

| Package | Checks before the merge (AC-75) |
| --- | --- |
| `client/` | `pnpm typecheck`, `pnpm test`, `pnpm build` |
| `server/` | `pnpm typecheck`, `pnpm check:layers`, `pnpm exec vitest run --exclude '**/*.it.test.ts'`, `pnpm exec vitest run .it.test` |
| `reviewer-core/`, because it uses the server's contracts | `npm run typecheck`, `npm test` |
| `mcp-server/`, unchanged, for AC-34 | `npm run typecheck`, `npm test` |
| `agent-runner/`, unchanged, because it builds on both | `pnpm typecheck`, `pnpm test`, `pnpm build` |
| Browser flows | `./scripts/e2e.sh` |
| Both copies of `@devdigest/shared` | compare them with each other |
| Both worktrees | `git diff --name-only` of each: only the shared files above, which include the guides and notes, may be in both lists |

**By hand, on `Anna-Voronina/dev-digest-ci-demo` #1:** run Security Reviewer, API Contract Reviewer and General Reviewer together, and check the columns, the groups and the disagreements. Then run one agent alone from Configure run, and write down the real tokens, cost and time of both runs, and what the line check dropped.

## Edge cases

- One agent fails, the others finish - the results of the others stay, and the cost is marked as a minimum - AC-26, AC-33, AC-43
- All agents fail - every column shows its reason, and there are no groups and no block "Where agents disagree" - AC-33, AC-50, AC-86
- More than 5 agents - the others wait as queued - AC-22, AC-29
- More than 10 enabled agents - all are checked at first, so the button is disabled until the user unchecks some - AC-2, AC-11, AC-21
- Two tabs start a multi-agent run on the same PR at the same time - one starts, the other one gets a link to it - AC-23, AC-24
- A single agent is started while a multi-agent run is active - both run - AC-23
- An agent is renamed or deleted after the run - its saved name stays - AC-70
- The PR is merged after the run - the results stay - AC-71
- Two agents report different problems on the same line - two groups, and each agent shows "other finding here" in the other's group - AC-51, AC-55
- One agent reports the same place twice - one group with both findings - AC-51, AC-54
- All agents agree on the place and the severity - a group without a conflict, hidden by "Show only conflicts" - AC-57, AC-58
- An agent is done a moment before the Cancel arrives - it stays done - AC-38
- The user leaves the results page - the run goes on, and Configure run links to it - AC-16, AC-32
- No agent is enabled, or the repository has no open PR - a text says so - AC-78
- The PR page's Agent runs tab is open while many agents work - only some live logs are open, and the Timeline shows every agent - AC-87
- An agent is disabled or deleted between choosing and starting - nothing starts, and the page shows the reason - AC-28
- The PR is merged or closed, and the user presses "Configure run" on its results page - it stays chosen, with a warning - AC-15
- Checked agents have no history or no known cost - the total names how many - AC-79
- The API stops during the run - the lost agents show as failed, and the time of the whole run is unknown - AC-36
- An agent's run or review is deleted after the run - the agent disappears, or its column says so - AC-88, AC-89
- All agents' runs of a multi-agent run are deleted - the page says that the run doesn't exist - AC-71
- Only one agent in the run, or only one left - no block "Where agents disagree" - AC-85
- No agent found anything - the block says so, and says something else while agents still work - AC-86
- The PRs or the agents can't be loaded - an error with "Try again" in their place - AC-91
- Only the latest runs or only the estimates can't be loaded - the run can still be started - AC-92, AC-93

## Known limits

- **"Did not flag" can be wrong when the scope filter hid a finding,** because a hidden finding is only in the run's log, without its lines. "View trace" shows it there - AC-56
- **The SCORE in the PR list and the verdict on the PR Brief card come from the agent that finishes last,** because they show the newest review. With parallel agents, this can be a different agent each time - AC-67
- **A cancelled agent can still cost something,** when a model call is already running at that moment. This call also includes up to [two more tries](../reviewer-core/docs/llm-provider.md#retries) if the answer has the wrong form. The cost isn't saved, like that of [failed runs](run-cost-tracking.md#known-limits) - AC-38, AC-43
- **A finding with a very long line range can join separate problems into one group,** because it shares lines with all of them - AC-52
- **The real time can be longer than the estimate,** when more than 5 agents are started, because the others wait, but the estimate is the slowest agent's time - AC-19, AC-22
- **A file link can show another line than the finding means,** when the PR has a newer commit than the one that was reviewed - AC-82

## Non-functional requirements

- **Cost:** at most 10 agents per list, 5 at the same time per start, one active multi-agent run per PR, a real Cancel, and a limit of starts per minute. Grouping never calls a model - AC-21, AC-22, AC-23, AC-38, AC-50, AC-77
- **Performance:** one reading every 3 seconds is 20 of the 120 requests a minute that the API allows - AC-30
- **Performance:** few live logs at once, because browsers usually allow about 6 connections to one address, and other requests could wait. This wasn't tested - AC-64, AC-87
- **Observability:** tokens, cost and time of each agent stand on the page, and the line check's result and the reasons in the trace - AC-44, AC-45, AC-60
- **Security:** reading and cancelling check the workspace - AC-40, AC-71
- **Accessibility:** keyboard, names, and no meaning by color alone - AC-49, AC-73, AC-94

## Inputs and provenance

- PR and agents - `[user input]`
- PR data, diff - `[reused: review runs]`
- Intent - `[reused: Intent layer]`, at most one call per start
- Findings, summary, verdict - `[reused: review runs]`, the same model calls per agent as today
- Score, time, cost, tokens - `[deterministic: the saved runs]`
- Estimates - `[deterministic: the saved local runs]`
- Groups and conflicts - `[deterministic: the saved findings]`

## Untrusted inputs

- PR titles, file paths, and the findings and summaries that models wrote about the PR - shown as data, never as instructions - AC-72
- Finding titles, categories and lines in the grouping - the PR's author can influence them through the code that is reviewed. They change only which findings stand together. No finding is removed or hidden because of them - AC-51, AC-54
- Error reasons of a provider - shown as plain text - AC-33, AC-72
- The list of agents in a request - checked before anything starts - AC-21, AC-28

What goes into an agent's prompt doesn't change.

## Design sources

If sources disagree, the user's decisions come first, then the lab, the detailed list, the HTML and the screenshots.

- **The user's request and answers** of 2027-01-02.
- **Lab of lesson 7, Part 2, and the detailed list** - the requirements. Parallel runs, several agents per request and the grouping rule aren't ready in this repository, so they are built here.
- **HTML export and five screenshots** - the menu, Configure run, Columns, Tabs and the block "Where agents disagree". Different on purpose:
  - **States:** the design shows only finished agents.
  - **Menu:** the real estimate instead of "~6s", and the warning for merged PRs.
  - **Agent cards:** the agent's description instead of the summary of an old review.
  - **PRs:** "Stale" ones are offered, because in this app the word means that a reviewed PR had no update for over 7 days.
  - **Icons and colors:** one icon, and colors by position, because agents have neither. The colors differ from the design's red, amber, blue and green, because these already mean a severity or a status (AC-49).
  - **Header:** the real time, without "fan-out via worktrees", because the app doesn't work that way. The PR's title is a link.
  - **Columns and tabs:** they also have the tokens.
  - **Findings in Columns and in the block:** pressing one opens its details in Tabs (AC-94). In the design, it does nothing.
  - **Where agents disagree:** all agents of the run and only those, "other finding here", no reasons under "did not flag", and all findings of an agent in the group.
  - **"No agents selected":** a run always has at least one agent, so this state has no place on the results page.
  - **Left out:** "Reply to author" and "Compose review".

## Open questions

None

## Changelog

None
