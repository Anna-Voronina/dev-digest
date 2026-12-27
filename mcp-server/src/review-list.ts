/** Turns a PR's runs and reviews into the list the model reads. Pure: it sends no request and logs nothing. */
import type { PullRun, Review } from './api-schemas.js';
import { buildNoteField, countBySeverity, filterKeptFindings } from './run-answer.js';

/** The API's status for a PR whose newest commit has no review. */
const NEEDS_REVIEW_STATUS = 'needs_review';

const OUT_OF_DATE_NOTE =
  'The newest commit of this pull request has not been reviewed: these results may be out of date.';
const NO_REVIEW_NOTE = 'This pull request has no review yet.';
const READ_ONE_NOTE = 'Call get_findings with a run_id to see the findings of that review.';
const NO_RUN_ID_NOTE = 'A review with run_id null has no run: its findings are only in DevDigest.';

export interface ReviewListSource {
  repoName: string;
  prNumber: number;
  prStatus: string;
  runs: PullRun[];
  reviews: Review[];
}

export function buildReviewList({ repoName, prNumber, prStatus, runs, reviews }: ReviewListSource) {
  const statusByRunId = new Map<string | null, string | null>(
    runs.map((run) => {
      return [run.run_id, run.status];
    }),
  );
  const runningEntries = runs
    .filter((run) => {
      return run.status === 'running';
    })
    .sort(compareStartTimes)
    .map((run) => {
      return { run_id: run.run_id, agent: run.agent_name, status: 'running' };
    });

  // Only the API says which review is an agent's latest. A review is saved before its run ends,
  // so a run that still counts as running is listed once, as running.
  const finishedEntries = reviews
    .filter((review) => {
      return review.kind === 'review' && review.is_latest_round && statusByRunId.get(review.run_id) !== 'running';
    })
    .sort(compareReviewDates)
    .map((review) => {
      // A run can fail after its review was saved. A review without a run counts as done.
      const runStatus = statusByRunId.has(review.run_id) ? statusByRunId.get(review.run_id)! : 'done';

      return formatReview(review, runStatus);
    });

  const entries = [...runningEntries, ...finishedEntries];

  // Only a done review has results, so nothing else can be out of date.
  const hasResults = finishedEntries.some((entry) => {
    return entry.status === 'done';
  });
  const isOutOfDate = prStatus === NEEDS_REVIEW_STATUS && hasResults;
  const notes = [...(isOutOfDate ? [OUT_OF_DATE_NOTE] : []), ...buildListNotes(entries)];

  return {
    repo: repoName,
    pr: prNumber,
    reviews: entries,
    ...buildNoteField(notes),
  };
}

/** A review gets its verdict, score and counts only if its run is done. */
function formatReview(review: Review, status: string | null) {
  const results =
    status === 'done'
      ? {
          verdict: review.verdict,
          score: review.score,
          counts: countBySeverity(filterKeptFindings(review.findings)),
        }
      : {};

  return {
    run_id: review.run_id,
    agent: review.agent_name ?? null,
    status,
    reviewed_at: review.created_at,
    ...results,
  };
}

/** Newest first. Both dates are ISO texts, so they sort as text. */
function compareReviewDates(first: Review, second: Review): number {
  return second.created_at.localeCompare(first.created_at);
}

/** Newest first. */
function compareStartTimes(first: PullRun, second: PullRun): number {
  return (second.ran_at ?? '').localeCompare(first.ran_at ?? '');
}

function buildListNotes(entries: { run_id: string | null; status: string | null }[]): string[] {
  if (entries.length === 0) {
    return [NO_REVIEW_NOTE];
  }

  // For a failed or cancelled run, get_findings returns only an error.
  const hasReadableRun = entries.some((entry) => {
    return entry.run_id !== null && (entry.status === 'running' || entry.status === 'done');
  });
  const hasMissingRunId = entries.some((entry) => {
    return entry.run_id === null;
  });

  return [...(hasReadableRun ? [READ_ONE_NOTE] : []), ...(hasMissingRunId ? [NO_RUN_ID_NOTE] : [])];
}
