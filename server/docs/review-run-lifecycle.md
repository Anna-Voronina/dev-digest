# Life of a review run

What happens between clicking "Run review" and seeing the result. For what goes into the prompt, see "Review context" in [`../README.md`](../README.md).

## Steps

1. `POST /pulls/:id/review` picks the agents: one (`agentId`) or all enabled ones (`all: true`).
2. `ReviewService.runReview` creates one `agent_runs` row per agent with status `running`, then returns their ids right away. The client needs the ids to open the live log.
3. `ReviewRunExecutor.executeRuns` continues in the background. The request doesn't wait for it.
4. The PR is refreshed from GitHub: title, description, newest commit, files and commits. If GitHub fails, has no token or takes longer than 30 seconds, the saved data is used.
5. The PR intent is prepared once and shared by all agents (`container.prIntent`, module `src/modules/intent/`). Reviews of the same PR that start at the same time wait for one preparation. See "Intent step".
6. The PR diff is loaded once and shared by all agents. It comes from the local clone, or from the saved `pr_files` if the clone can't provide it.
7. Agents run one after another, so three agents take about three times as long as one. If one fails, the others still run. If loading the diff fails, all of them fail.
8. For each agent, `runOneAgent` gets the model, adds repo context, reads the attached project documents from the local clone and calls `reviewPullRequest` in `reviewer-core`, with the intent if there is one. The engine checks the cited lines and then, at high or medium confidence, hides minor findings outside the intent's scope.
9. It then saves, in this order: the review, its findings, the PR's `last_reviewed_sha`, the finished run, and the trace. This isn't one transaction.

## Intent step

- There is no intent yet, or the title, description or newest commit changed since the saved one: a new intent is generated.
- The saved one is current and no source is worth another try: it is used without a model call.
- The saved one is current but some sources were unavailable, or their tracker wasn't connected: only those are read again. If at least one can now be read, the intent is generated again. If none can, or generating fails, the saved one is used.
- The intent is missing or outdated and can't be generated: the review runs without intent and without the filter. The step never fails a run.

Its log lines go to every run of the request. They show the sources, the model call with its tokens and cost, and why a review has no intent. Hidden findings are listed only in the run log, by title and file.

## Run statuses

| Status | When | Review | Trace | Cost | Error text |
|---|---|---|---|---|---|
| `running` | from creation to the end | no | no | no | no |
| `done` | the agent finished | yes | yes | yes, if known | no |
| `failed` | an error, such as a missing key or a model timeout | no | yes, the log so far and the documents | no | yes |
| `failed` after a restart | the API stopped during the run | no | no | no | no |
| `cancelled` | the user cancelled it | no | no | no | no |

`cancelled` can still change afterwards, see "Known problem" below.

## Documents in a trace

- A finished run's trace lists the documents that were sent (`specs_read`, `documents_sent`) and skipped (`documents_skipped`), and holds each sent text in `prompt_assembly.document_blocks`.
- A failed run's trace has the same lists, without the texts. They are empty when the run failed before its documents were read, for example on the diff or the model key.
- `GET /runs/:id/trace` answers 404 for a run of another workspace.

## Reading a result by run id

`GET /runs/:id` returns `run_id`, `agent_name`, `status` and `review`, for a caller that has only the run id.

- `review` holds the verdict, summary, score and all findings, dismissed ones included (`dismissed_at`).
- It is `null` unless the status is `done`, because the review is saved before the run is finished. It is also `null` when the review was deleted.
- `agent_name` is `null` when the agent was deleted.
- A failed run's error text isn't part of the answer.
- An unknown run, or one of another workspace, is a 404.

## Live log

- `RunLogger` sends each event of a run to the live stream, the run's buffer and the server log.
- `RunBus` keeps the buffers in memory. Someone who opens `GET /runs/:id/events` late gets the earlier events first, then the live ones.
- At the end, the buffer is saved in the run's trace (`run_traces`). The trace doesn't exist before that, so `GET /runs/:id/trace` returns 404 while a run is active.

## Restarts

- Runs live in the API process, so stopping the API ends them.
- On the next start, `reapStaleRunningRuns` marks every `running` row as `failed`. It can't know the reason, so there is no error text.
- This is only correct with a single API instance. A second one would mark the first one's active runs as failed.

## Known problem: cancel

Cancelling marks the row as `cancelled` and closes the live log, but doesn't stop the work. The run continues, saves its result, and its final status replaces `cancelled`. Cause and fix: see the cancel entry in [`../INSIGHTS.md`](../INSIGHTS.md).

## Code

- `src/modules/reviews/`: `routes.ts`, `service.ts`, `run-executor.ts`, `diff-loader.ts`, `run-result/`
- `src/modules/intent/`: `service.ts` (`ensureIntent`)
- `src/platform/`: `sse.ts` (`RunBus`), `run-logger.ts` (`RunLogger`)
