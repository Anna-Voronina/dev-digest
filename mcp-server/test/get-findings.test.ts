import { describe, expect, it } from 'vitest';
import { startFakeApi } from './helpers/api.js';
import { connectClient } from './helpers/client.js';
import {
  API_SECRET_TEXT,
  ASK_FIRST_SENTENCE,
  buildFinding,
  buildReview,
  buildRun,
  OTHER_RUN_ID,
  PULL_ID,
  REPO_ID,
  RUN_ID,
  RUN_ROUTE,
  serveDefaults,
  START_ROUTE,
} from './helpers/fixtures.js';

async function prepare(waitTimes?: { intervalMs: number; limitMs: number }) {
  const api = await startFakeApi();
  serveDefaults(api);
  const connection = await connectClient(api.url, waitTimes);

  return { api, ...connection };
}

function buildRunWithFindings(findings: unknown[]) {
  return buildRun({ review: { verdict: 'comment', summary: 'A summary.', score: 70, findings } });
}

const MIXED_FINDINGS = [
  buildFinding({ severity: 'SUGGESTION', title: 'third' }),
  buildFinding({ severity: 'CRITICAL', title: 'first' }),
  buildFinding({ severity: 'WARNING', title: 'second' }),
];

describe('get_findings with run_id', () => {
  it('reads a run that run_agent_on_pr gave back as running, once it is done', async () => {
    const { api, call } = await prepare({ intervalMs: 5, limitMs: 20 });
    api.on(RUN_ROUTE, { json: buildRun({ status: 'running', review: null }) });
    const started = await call('run_agent_on_pr', { repo: 'acme/web', pr: 42, agent: 'Security Reviewer' });
    api.on(RUN_ROUTE, { json: buildRun() });

    const outcome = await call('get_findings', { run_id: started.answer.run_id });

    expect(started.answer.status).toBe('running');
    expect(outcome.answer).toMatchObject({ run_id: RUN_ID, status: 'done', verdict: 'request_changes', score: 53 });
    expect(outcome.answer.findings).toHaveLength(1);
    expect(api.countCalls(START_ROUTE)).toBe(1);
  });

  it('adds explanations, suggestions and the summary only with include_details', async () => {
    const { call } = await prepare();

    const plain = await call('get_findings', { run_id: RUN_ID });
    const detailed = await call('get_findings', { run_id: RUN_ID, include_details: true });

    const basic = {
      severity: 'CRITICAL',
      category: 'security',
      file: 'src/a.ts',
      lines: '12-18',
      title: 'Hardcoded secret',
    };
    expect(plain.answer.findings).toEqual([basic]);
    expect(plain.answer).not.toHaveProperty('summary');
    expect(plain.text).toBe(JSON.stringify(plain.answer));
    expect(detailed.answer.findings).toEqual([
      { ...basic, explanation: 'A key is in the source.', suggestion: 'Move it to the environment.' },
    ]);
    expect(detailed.answer.summary).toBe('One secret.');
  });

  it('leaves out less severe findings with min_severity, without changing the counts', async () => {
    const { api, call } = await prepare();
    api.on(RUN_ROUTE, { json: buildRunWithFindings(MIXED_FINDINGS) });

    const outcome = await call('get_findings', { run_id: RUN_ID, min_severity: 'WARNING' });

    expect(
      outcome.answer.findings.map((finding: { title: string }) => {
        return finding.title;
      }),
    ).toEqual(['first', 'second']);
    expect(outcome.answer.counts).toEqual({ critical: 1, warning: 1, suggestion: 1 });
  });

  it('reads all 60 findings with offset, none twice', async () => {
    const { api, call } = await prepare();
    const findings = Array.from({ length: 60 }, (_, index) => {
      return buildFinding({ title: `finding-${index}`, start_line: index + 1, end_line: index + 1 });
    });
    api.on(RUN_ROUTE, { json: buildRunWithFindings(findings) });

    const first = await call('get_findings', { run_id: RUN_ID });
    const second = await call('get_findings', { run_id: RUN_ID, offset: 50 });

    const titles = [...first.answer.findings, ...second.answer.findings].map((finding) => {
      return finding.title;
    });
    expect(titles).toHaveLength(60);
    expect(new Set(titles).size).toBe(60);
    expect(first.answer.note).toContain('60');
    expect(first.answer.note).toContain('offset 50');
    expect(second.answer.note).toContain('51-60 of 60');
  });

  it.each([-1, 1.5])('refuses the offset %s without a request', async (offset) => {
    const { api, call } = await prepare();

    const outcome = await call('get_findings', { run_id: RUN_ID, offset });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('offset');
    expect(api.requests).toEqual([]);
  });

  it('answers status running at once, with a note to try again', async () => {
    const { api, call } = await prepare();
    api.on(RUN_ROUTE, { json: buildRun({ status: 'running', review: null }) });

    const outcome = await call('get_findings', { run_id: RUN_ID });

    expect(outcome.isError).toBe(false);
    expect(outcome.answer).toEqual({
      run_id: RUN_ID,
      status: 'running',
      agent: 'Security Reviewer',
      note: expect.stringMatching(/30 seconds or more/),
    });
    expect(api.listCalls()).toEqual([RUN_ROUTE]);
  });

  it.each([
    { name: 'a failed run', run: { status: 'failed', review: null }, expected: "the PR's Agent runs tab", asks: false },
    { name: 'a cancelled run', run: { status: 'cancelled', review: null }, expected: 'cancelled', asks: true },
    { name: 'a deleted review', run: { review: null }, expected: 'deleted', asks: true },
  ])('is an error with the run id for $name', async ({ run, expected, asks }) => {
    const { api, call } = await prepare();
    api.on(RUN_ROUTE, { json: buildRun({ ...run, error: API_SECRET_TEXT }) });

    const outcome = await call('get_findings', { run_id: RUN_ID });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain(RUN_ID);
    expect(outcome.text).toContain(expected);
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(outcome.text.includes(ASK_FIRST_SENTENCE)).toBe(asks);
    expect(outcome.text.endsWith(ASK_FIRST_SENTENCE)).toBe(asks);
  });

  it('never shows another review for an unknown run id', async () => {
    const { api, call } = await prepare();
    api.on(`GET /pulls/${PULL_ID}/reviews`, { json: [buildReview()] });
    api.on(`GET /runs/${OTHER_RUN_ID}`, { status: 404, json: { error: { message: API_SECRET_TEXT } } });

    const outcome = await call('get_findings', { run_id: OTHER_RUN_ID });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('run_agent_on_pr');
    expect(outcome.text).not.toContain('Hardcoded secret');
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(api.listCalls()).toEqual([`GET /runs/${OTHER_RUN_ID}`]);
  });

  it('refuses a run id that is not a uuid without a request', async () => {
    const { api, call } = await prepare();

    const outcome = await call('get_findings', { run_id: '../agents' });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('Use the run_id that run_agent_on_pr returned: it is a uuid.');
    expect(api.requests).toEqual([]);
  });

  it('refuses severity instead of min_severity, by name', async () => {
    const { api, call } = await prepare();

    const outcome = await call('get_findings', { run_id: RUN_ID, severity: 'CRITICAL' });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('Unrecognized key: "severity"');
    expect(api.requests).toEqual([]);
  });
});

describe('the two forms of get_findings', () => {
  it.each([
    { name: 'nothing', args: {} },
    { name: 'only repo', args: { repo: 'acme/web' } },
    { name: 'only pr', args: { pr: 42 } },
    { name: 'run_id with repo', args: { run_id: RUN_ID, repo: 'acme/web' } },
    { name: 'run_id with pr', args: { run_id: RUN_ID, pr: 42 } },
    { name: 'both forms', args: { run_id: RUN_ID, repo: 'acme/web', pr: 42 } },
  ])('names both forms for $name, without a request', async ({ args }) => {
    const { api, call } = await prepare();

    const outcome = await call('get_findings', args);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('run_id');
    expect(outcome.text).toContain('repo and pr');
    expect(api.requests).toEqual([]);
  });

  it.each([
    { name: 'include_details', args: { include_details: true } },
    { name: 'offset', args: { offset: 20 } },
  ])('refuses $name with repo and pr, without a request', async ({ name, args }) => {
    const { api, call } = await prepare();

    const outcome = await call('get_findings', { repo: 'acme/web', pr: 42, ...args });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain(name);
    expect(outcome.text).toContain('only with run_id');
    expect(api.requests).toEqual([]);
  });

  it('accepts the default include_details and offset with repo and pr', async () => {
    const { api, call } = await prepare();
    api.on(`GET /pulls/${PULL_ID}/runs`, { json: [] });

    const outcome = await call('get_findings', { repo: 'acme/web', pr: 42, include_details: false, offset: 0 });

    expect(outcome.isError).toBe(false);
  });

  it('names the imported repositories for an unknown one', async () => {
    const { api, call } = await prepare();

    const outcome = await call('get_findings', { repo: 'acme/missing', pr: 42 });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('acme/web');
    expect(api.listCalls()).toEqual(['GET /repos']);
  });

  it('still lists a run that finishes between reading the runs and the reviews', async () => {
    const { api, call } = await prepare();
    // The run is running for whichever request arrives first, and done for the next one.
    let isFinished = false;
    const answerThenFinish = (read: () => unknown[]) => {
      return () => {
        const json = read();
        isFinished = true;

        return { json };
      };
    };
    api.on(
      `GET /pulls/${PULL_ID}/runs`,
      answerThenFinish(() => {
        const status = isFinished ? 'done' : 'running';

        return [{ run_id: RUN_ID, agent_name: 'Security Reviewer', status }];
      }),
    );
    api.on(
      `GET /pulls/${PULL_ID}/reviews`,
      answerThenFinish(() => {
        return isFinished ? [buildReview()] : [];
      }),
    );

    const outcome = await call('get_findings', { repo: 'acme/web', pr: 42 });

    expect(outcome.answer.reviews).toEqual([expect.objectContaining({ run_id: RUN_ID })]);
  });

  it('names existing PR numbers for an unknown one', async () => {
    const { api, call } = await prepare();

    const outcome = await call('get_findings', { repo: 'acme/web', pr: 7 });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('#42');
    expect(api.listCalls()).toEqual(['GET /repos', `GET /repos/${REPO_ID}/pulls`]);
  });
});
