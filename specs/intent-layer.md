# Intent layer

Say why a PR was opened and what is in and out of its scope, show it on the PR page, and give it to reviews, which hide minor findings outside that scope.

## What the intent is

- A summary, an in-scope list, an out-of-scope list, a confidence and the list of sources.
- Out-of-scope items name the work itself: a leading "No" is removed, so "No new endpoints" is saved as "New endpoints".
- One intent is saved per PR, and generating again replaces it.
- A separate model writes it, chosen in Settings → Feature Models ("PR Review · Intent"). The default is `deepseek/deepseek-v4-flash` on OpenRouter.

## Before a review

This is what is called before the review model.

```mermaid
sequenceDiagram
  participant Run as Review run
  participant Intent as Intent service
  participant GitHub
  participant Linear
  participant Cheap as Intent model
  participant Reviewer as Review model
  Run->>Intent: ask for the PR's intent
  Intent->>GitHub: refresh the PR
  opt generating or retrying sources
    Intent->>GitHub: read linked issues and documents
    Intent->>Linear: read linked tickets, if a key is saved
  end
  opt a new intent is needed
    Intent->>Cheap: title, description, files, hunk headers, sources
    Cheap-->>Intent: summary, scope, confidence
  end
  Intent-->>Run: the intent, or none
  Run->>Reviewer: the diff, with the intent if there is one
  Reviewer-->>Run: findings
  Run->>Run: hide minor out-of-scope findings, if labelled
```

## When it's generated

- **A review first refreshes the PR from GitHub.** If GitHub fails, has no token or takes longer than 30 seconds, the saved PR data is used.
- **It generates the intent** if there is none, or if the title, description or newest commit changed.
- **Otherwise it reuses the saved one,** without a model call, unless a retried source can now be read. Choosing another intent model doesn't replace it.
- **Retry:** sources that were unavailable, or whose tracker wasn't connected, are read again. If at least one can now be read, the intent is generated again.
- **One preparation is shared** by all agents of a run, and by reviews of the same PR that run at the same time.
- **A failure never fails a review.** If a missing or outdated intent can't be generated, the review runs without it. If only the generation after a retry fails, the saved one is used.
- **The user can generate it at any time** on the PR page. This also refreshes the PR. If it fails, the saved intent stays.

## Sources

The intent is based on the PR title, the description, the changed file names, their hunk headers and what the PR points at. It never gets the added, removed or context lines of the diff.

References come from the description, plus a ticket ID at the start of the title (`ENG-12:` or `[ENG-12]`). These are read:

- Issues and PRs of the same repository: `#12`, `GH-12`, `owner/repo#12` or a link.
- Text files of the same repository (`.md`, `.mdx`, `.markdown`, `.txt`, `.rst`, `.adoc`) that the description links or mentions. They're read at the PR's newest commit, also if the link names another branch.
- Linear tickets, when a Linear key is saved: a `linear.app` link, the ID in the title, or an ID after words such as "closes", "implements", "refs" or "part of".

Fenced code blocks, HTML comments, images, anchors and the PR's own number are ignored. Links to other places are never requested.

A source that wasn't read is shown as missing context, and the model is told not to guess its content:

| Reason | When |
|---|---|
| empty | there is no description |
| unavailable | it couldn't be read |
| tracker not connected | a ticket, and no Linear key is saved |
| other repository | an issue or file link to another repository |
| unsupported link | any other link that isn't read |
| over the limit | more references than can be read |

## Limits

| What | Limit |
|---|---|
| References read | 5, those after "closes", "fixes" or "resolves" first, then in text order |
| References listed | 20 |
| Text per source, and of the description | 8,000 characters |
| File list with hunk headers | 100 files and 12,000 characters |
| Code on a hunk header line | 80 characters |
| Summary | 300 characters, cut after a whole word with "…" |
| Each scope list | 8 items of 160 characters, cut the same way |
| All source reads together | 10 seconds |
| Model call | 90 seconds, one retry |

## Confidence

The sources set the highest possible level. The model can only lower it.

| Level | When |
|---|---|
| High | there is a description, at least one reference was read, and nothing is missing |
| Low | there is no description and no reference was read, or the in-scope list is empty |
| Medium | everything else |

## In a review

- The intent goes into the review prompt as untrusted data.
- At high or medium confidence, the model labels each finding against it, and minor out-of-scope findings are hidden. A missing source alone doesn't turn this off. What stays visible: [scope filter](../reviewer-core/specs/review-output.md#scope-filter).
- At low confidence, nothing is labelled or hidden.
- Without an intent, the prompt and the answer format are those of a review without this feature.
- The score, finding count and blockers count only visible findings.

For the steps of a run, see [life of a review run](../server/docs/review-run-lifecycle.md).

## On the PR page

- The Intent card is on the Overview tab, at the place that AC-1 of the [PR Brief](2026-12-30-pr-brief.md#overview-tab) sets. It shows the summary, both scope lists, the confidence, the sources and the missing context. At low confidence, it also says why.
- It has a button to generate or regenerate the intent, and says when the PR has changed since the intent was generated. That is judged from the PR data saved in the app.
- For the tag on findings, see [Agent runs tab](../client/specs/agent-runs-tab.md#out-of-scope-findings).
- The run details show the intent that went into the prompt.

## API

| Request | Result | Errors |
|---|---|---|
| `GET /pulls/:id/intent` | the saved intent or `null`, whether it's outdated and whether one is being prepared. Never calls GitHub or a model | 404, 422 |
| `POST /pulls/:id/intent` (no body) | refreshes the PR, generates the intent and returns the same shape | 404, 422, 429 (over 10 a minute), 500 `config_error` (no model key), 502 (the model failed, took too long or returned no summary) |

404 also covers a PR of another workspace, and 422 an id that isn't a UUID.

## Linear key

It's optional and added in Settings → API Keys. It is checked before it's saved, and a key that fails the check isn't saved.

## Logs

- A review's run log shows the sources with their status, the intent call and each review call (model, prompt parts with estimated tokens, real tokens, cost), why there is no intent, and each hidden finding by title and file.
- Generating from the PR page logs to the API log only.
- The intent step doesn't log descriptions, source texts, diff code, API keys or raw provider messages. Finding titles in the log are the review model's own text.
- The intent call's cost is in no total, see [run cost tracking](run-cost-tracking.md).

## Privacy

| Receiver | What it gets |
|---|---|
| The intent model's provider | title, description (without HTML comments), changed file names, hunk headers with the code on those lines, texts of the read issues, documents and tickets, and names of the missing sources |
| The review agent's provider | what a review sends anyway (see [review context](../server/README.md#review-context-non-obvious)), plus the summary and scope lists, which can repeat what the sources say |
| The "Risk Brief" model's provider | when the user generates a [PR Brief](2026-12-30-pr-brief.md#what-the-model-gets): the summary, scope lists and confidence of the saved intent, also when it's outdated, and whether it is |
| GitHub | issue numbers and file paths to read |
| Linear | ticket IDs to read |

Source texts aren't saved, only their names and status.

## Known limits

- **These aren't listed when they can't be read:** links written as `[spec]: docs/spec.pdf`, HTML links with a relative address, and addresses starting with `//`.
- **Folders named `user-attachments`:** full links into them are ignored, and so are relative links to files that aren't text files.
- **A link target with `@` in its first folder name,** such as `pkg@1.2/readme.md`, is taken for a web address.
- **Editing a linked issue or ticket doesn't make the intent outdated.** Regenerate does it.
- **Hidden findings can be seen only in the run's log and in "Raw output",** and can't be restored.
