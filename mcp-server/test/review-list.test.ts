import { describe, expect, it } from 'vitest';
import { startFakeApi } from './helpers/api.js';
import { connectClient } from './helpers/client.js';
import {
  API_SECRET_TEXT,
  buildFinding,
  buildReview,
  OTHER_AGENT_ID,
  OTHER_RUN_ID,
  PULL_ID,
  REPO_ID,
  RUN_ID,
  serveDefaults,
  THIRD_RUN_ID,
} from './helpers/fixtures.js';

const OUT_OF_DATE_NOTE =
  'The newest commit of this pull request has not been reviewed: these results may be out of date.';

interface ListSource {
  reviews?: unknown[];
  runs?: unknown[];
  status?: string;
}

async function readList({ reviews = [], runs = [], status = 'reviewed' }: ListSource) {
  const api = await startFakeApi();
  serveDefaults(api);
  api.on(`GET /repos/${REPO_ID}/pulls`, { json: [{ id: PULL_ID, number: 42, status }] });
  api.on(`GET /pulls/${PULL_ID}/runs`, { json: runs });
  api.on(`GET /pulls/${PULL_ID}/reviews`, { json: reviews });
  const { call, log } = await connectClient(api.url);

  const outcome = await call('get_findings', { repo: 'acme/web', pr: 42 });

  return { api, outcome, log };
}

/** A run as the API's run history sends it, error text included. Running unless overridden. */
function buildPullRun(overrides: Record<string, unknown> = {}) {
  return {
    run_id: OTHER_RUN_ID,
    agent_id: OTHER_AGENT_ID,
    agent_name: 'General Reviewer',
    status: 'running',
    error: null,
    ran_at: '2026-12-27T11:00:00.000Z',
    ...overrides,
  };
}

describe('get_findings with repo and pr', () => {
  it("lists running reviews and each agent's latest one, newest first, with counts and no findings", async () => {
    const { api, outcome } = await readList({
      runs: [buildPullRun(), buildPullRun({ run_id: RUN_ID, status: 'done' })],
      reviews: [
        buildReview({ agent_name: 'Older', run_id: THIRD_RUN_ID, created_at: '2026-12-25T10:00:00.000Z' }),
        buildReview({
          findings: [
            buildFinding(),
            buildFinding({ severity: 'WARNING' }),
            buildFinding({ severity: 'SUGGESTION' }),
            buildFinding({ severity: 'SUGGESTION' }),
            buildFinding({ dismissed_at: '2026-12-27T12:00:00.000Z' }),
          ],
        }),
        buildReview({ agent_name: 'SUPERSEDED', is_latest_round: false }),
        buildReview({ agent_name: 'SUMMARY', kind: 'summary', run_id: null }),
      ],
    });

    expect(outcome.answer).toEqual({
      repo: 'acme/web',
      pr: 42,
      reviews: [
        { run_id: OTHER_RUN_ID, agent: 'General Reviewer', status: 'running' },
        {
          run_id: RUN_ID,
          agent: 'Security Reviewer',
          status: 'done',
          reviewed_at: '2026-12-27T10:00:00.000Z',
          verdict: 'request_changes',
          score: 53,
          counts: { critical: 1, warning: 1, suggestion: 2 },
        },
        {
          run_id: THIRD_RUN_ID,
          agent: 'Older',
          status: 'done',
          reviewed_at: '2026-12-25T10:00:00.000Z',
          verdict: 'request_changes',
          score: 53,
          counts: { critical: 1, warning: 0, suggestion: 0 },
        },
      ],
      note: expect.stringContaining('get_findings with a run_id'),
    });
    expect(outcome.text).not.toContain('Hardcoded secret');
    expect(outcome.text).not.toContain('SUMMARY-TEXT');
    expect(api.listCalls()).not.toContainEqual(expect.stringMatching(/^POST /));
  });

  it('lists a failed and a cancelled review with their status and date only, without the run error text', async () => {
    const { outcome, log } = await readList({
      runs: [
        buildPullRun({ run_id: RUN_ID, status: 'failed', error: API_SECRET_TEXT }),
        buildPullRun({ run_id: THIRD_RUN_ID, status: 'cancelled', error: API_SECRET_TEXT }),
      ],
      reviews: [
        buildReview(),
        buildReview({ agent_name: 'General Reviewer', run_id: THIRD_RUN_ID, created_at: '2026-12-25T10:00:00.000Z' }),
      ],
    });

    expect(outcome.answer.reviews).toEqual([
      { run_id: RUN_ID, agent: 'Security Reviewer', status: 'failed', reviewed_at: '2026-12-27T10:00:00.000Z' },
      { run_id: THIRD_RUN_ID, agent: 'General Reviewer', status: 'cancelled', reviewed_at: '2026-12-25T10:00:00.000Z' },
    ]);
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(log.mock.calls.flat().join(' ')).not.toContain('API-ERROR-TEXT');
  });

  it('counts a review without a run id, or without a run in the history, as done with its results', async () => {
    const { outcome } = await readList({
      runs: [buildPullRun({ run_id: OTHER_RUN_ID, status: 'failed' })],
      reviews: [
        buildReview({ run_id: null }),
        buildReview({ run_id: THIRD_RUN_ID, created_at: '2026-12-25T10:00:00.000Z' }),
      ],
    });

    const results = { verdict: 'request_changes', score: 53, counts: { critical: 1, warning: 0, suggestion: 0 } };
    expect(outcome.answer.reviews).toEqual([
      { run_id: null, agent: 'Security Reviewer', status: 'done', reviewed_at: '2026-12-27T10:00:00.000Z', ...results },
      {
        run_id: THIRD_RUN_ID,
        agent: 'Security Reviewer',
        status: 'done',
        reviewed_at: '2026-12-25T10:00:00.000Z',
        ...results,
      },
    ]);
  });

  it('leaves out a failed or cancelled run that saved no review', async () => {
    const { outcome } = await readList({
      runs: [
        buildPullRun({ status: 'failed', error: API_SECRET_TEXT }),
        buildPullRun({ run_id: THIRD_RUN_ID, status: 'cancelled' }),
        buildPullRun({ run_id: RUN_ID, status: 'done' }),
      ],
      reviews: [buildReview()],
    });

    expect(outcome.answer.reviews).toEqual([expect.objectContaining({ run_id: RUN_ID, status: 'done' })]);
  });

  it('lists a running run whose review is already saved only once, as running', async () => {
    const { outcome } = await readList({
      runs: [buildPullRun({ run_id: RUN_ID })],
      reviews: [buildReview()],
    });

    expect(outcome.answer.reviews).toEqual([{ run_id: RUN_ID, agent: 'General Reviewer', status: 'running' }]);
  });

  it('returns an empty list and says that there is no review yet', async () => {
    const { outcome } = await readList({});

    expect(outcome.isError).toBe(false);
    expect(outcome.answer.reviews).toEqual([]);
    expect(outcome.answer.note).toMatch(/no review yet/);
  });

  it('lists a review without a run id and says that its findings are only in DevDigest', async () => {
    const { outcome } = await readList({ reviews: [buildReview({ run_id: null })] });

    expect(outcome.answer.reviews[0].run_id).toBeNull();
    expect(outcome.answer.note).toContain('run_id null');
    expect(outcome.answer.note).toContain('only in DevDigest');
  });

  const failedReview = buildReview();
  const failedRun = buildPullRun({ run_id: RUN_ID, status: 'failed' });
  const cancelledReview = buildReview({ run_id: THIRD_RUN_ID });
  const cancelledRun = buildPullRun({ run_id: THIRD_RUN_ID, status: 'cancelled' });
  const unreadable = [
    { name: 'a failed review', reviews: [failedReview], runs: [failedRun] },
    { name: 'a cancelled review', reviews: [cancelledReview], runs: [cancelledRun] },
    { name: 'a failed and a cancelled review', reviews: [failedReview, cancelledReview], runs: [failedRun, cancelledRun] },
  ];

  it.each(
    unreadable.flatMap((source) => {
      return ['reviewed', 'needs_review'].map((status) => {
        return { ...source, status };
      });
    }),
  )('has no note at all for only $name on a $status PR', async ({ reviews, runs, status }) => {
    const { outcome } = await readList({ reviews, runs, status });

    expect(outcome.answer.reviews).toHaveLength(reviews.length);
    expect(outcome.answer).not.toHaveProperty('note');
  });

  it.each([
    {
      name: 'a done review',
      reviews: [failedReview, buildReview({ run_id: THIRD_RUN_ID })],
      runs: [failedRun, buildPullRun({ run_id: THIRD_RUN_ID, status: 'done' })],
    },
    { name: 'a running review', reviews: [failedReview], runs: [failedRun, buildPullRun()] },
  ])('says to read a review by run_id when a failed one is listed next to $name', async ({ reviews, runs }) => {
    const { outcome } = await readList({ reviews, runs });

    expect(outcome.answer.reviews).toHaveLength(2);
    expect(outcome.answer.note).toContain('get_findings with a run_id');
  });

  it('gives only the DevDigest note for a failed review next to one without a run id', async () => {
    const { outcome } = await readList({
      reviews: [failedReview, buildReview({ run_id: null })],
      runs: [failedRun],
    });

    expect(outcome.answer.reviews).toHaveLength(2);
    expect(outcome.answer.note).toContain('only in DevDigest');
    expect(outcome.answer.note).not.toContain('get_findings with a run_id');
  });

  it.each([
    { name: 'a finished review', source: { reviews: [buildReview()] } },
    { name: 'a finished review without a run id', source: { reviews: [buildReview({ run_id: null })] } },
    {
      name: 'a finished and a running review',
      source: { reviews: [buildReview()], runs: [buildPullRun()] },
    },
    {
      name: 'a finished and a failed review',
      source: {
        reviews: [buildReview(), buildReview({ run_id: THIRD_RUN_ID })],
        runs: [buildPullRun({ run_id: THIRD_RUN_ID, status: 'failed' })],
      },
    },
  ])('notes first that a needs_review PR with $name may be out of date', async ({ source }) => {
    const { outcome } = await readList({ ...source, status: 'needs_review' });

    expect(outcome.answer.note.startsWith(`${OUT_OF_DATE_NOTE} `)).toBe(true);
    expect(outcome.answer.note).toContain('run_id');
  });

  it.each([
    { name: 'a reviewed PR', status: 'reviewed', source: { reviews: [buildReview()] } },
    { name: 'a stale PR', status: 'stale', source: { reviews: [buildReview()] } },
    { name: 'a merged PR', status: 'merged', source: { reviews: [buildReview()] } },
    { name: 'a closed PR', status: 'closed', source: { reviews: [buildReview()] } },
    { name: 'only running reviews', status: 'needs_review', source: { runs: [buildPullRun()] } },
    {
      name: 'only a failed review',
      status: 'needs_review',
      source: { reviews: [buildReview()], runs: [buildPullRun({ run_id: RUN_ID, status: 'failed' })] },
    },
    {
      name: 'only a cancelled review',
      status: 'needs_review',
      source: { reviews: [buildReview()], runs: [buildPullRun({ run_id: RUN_ID, status: 'cancelled' })] },
    },
    { name: 'no reviews', status: 'needs_review', source: {} },
  ])('has no out-of-date note for $name', async ({ status, source }) => {
    const { outcome } = await readList({ ...source, status });

    expect(outcome.isError).toBe(false);
    expect(outcome.text).not.toContain('out of date');
  });
});
