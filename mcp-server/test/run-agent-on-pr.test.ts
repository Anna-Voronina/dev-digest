import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startFakeApi, type FakeReply } from './helpers/api.js';
import { connectClient } from './helpers/client.js';
import {
  AGENT_ID,
  API_SECRET_TEXT,
  ASK_FIRST_SENTENCE,
  buildAgent,
  buildRun,
  OTHER_AGENT_ID,
  OTHER_RUN_ID,
  PULL_ID,
  REPO_ID,
  RUN_ID,
  RUN_ROUTE,
  serveDefaults,
  START_ROUTE,
} from './helpers/fixtures.js';

const ARGUMENTS = { repo: 'acme/web', pr: 42, agent: 'Security Reviewer' };
const JOINED_NOTE = 'Joined a review that was already running. It may not include the latest push.';
const ACTIVE_ROUTE = `GET /pulls/${PULL_ID}/runs/active`;
const PULLS_ROUTE = `GET /repos/${REPO_ID}/pulls`;

const RUNNING = { json: buildRun({ status: 'running', review: null }) };

async function prepare(waitTimes?: { intervalMs: number; limitMs: number }) {
  const api = await startFakeApi();
  serveDefaults(api);
  const connection = await connectClient(api.url, waitTimes);

  return { api, ...connection };
}

/** Answers each read of the run with the next reply, and repeats the last one. */
function replyInTurn(replies: FakeReply[]) {
  let reads = 0;

  return () => {
    const reply = replies[Math.min(reads, replies.length - 1)]!;
    reads += 1;

    return reply;
  };
}

function listStarts(calls: string[]) {
  return calls.filter((call) => {
    return call.startsWith('POST ');
  });
}

describe('run_agent_on_pr', () => {
  it('starts one review, waits for it and returns the result', async () => {
    const { api, call } = await prepare();
    api.on(RUN_ROUTE, replyInTurn([RUNNING, RUNNING, { json: buildRun() }]));

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.answer).toEqual({
      run_id: RUN_ID,
      status: 'done',
      agent: 'Security Reviewer',
      verdict: 'request_changes',
      score: 53,
      counts: { critical: 1, warning: 0, suggestion: 0 },
      findings: [
        { severity: 'CRITICAL', category: 'security', file: 'src/a.ts', lines: '12-18', title: 'Hardcoded secret' },
      ],
    });
    expect(api.countCalls(START_ROUTE)).toBe(1);
    expect(listStarts(api.listCalls())).toEqual([START_ROUTE]);
    expect(api.countCalls(RUN_ROUTE)).toBe(3);

    const start = api.requests.find((request) => {
      return request.method === 'POST';
    });
    expect(JSON.parse(start!.body)).toEqual({ agentId: AGENT_ID });
  });

  it('joins a running review of the same agent and notes that it may miss the latest push', async () => {
    const { api, call } = await prepare();
    api.on(ACTIVE_ROUTE, { json: [{ run_id: RUN_ID, agent_id: AGENT_ID, agent_name: 'Security Reviewer' }] });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.answer).toMatchObject({ run_id: RUN_ID, status: 'done', score: 53, note: JOINED_NOTE });
    expect(listStarts(api.listCalls())).toEqual([]);
  });

  it('starts a new review when only another agent is running', async () => {
    const { api, call } = await prepare();
    api.on(ACTIVE_ROUTE, { json: [{ run_id: OTHER_RUN_ID, agent_id: OTHER_AGENT_ID, agent_name: 'Other' }] });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.answer.run_id).toBe(RUN_ID);
    expect(outcome.answer.note).toBeUndefined();
    expect(api.countCalls(START_ROUTE)).toBe(1);
    expect(api.countCalls(`GET /runs/${OTHER_RUN_ID}`)).toBe(0);
  });

  it('returns status running with the run id after the wait limit', async () => {
    const { api, call } = await prepare({ intervalMs: 5, limitMs: 30 });
    api.on(RUN_ROUTE, RUNNING);

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(false);
    expect(Object.keys(outcome.answer).sort()).toEqual(['agent', 'note', 'run_id', 'status']);
    expect(outcome.answer).toMatchObject({ run_id: RUN_ID, status: 'running', agent: 'Security Reviewer' });
    expect(outcome.answer.note).toMatch(/get_findings/);
    expect(outcome.answer.note).toMatch(/later/);
    expect(api.countCalls(START_ROUTE)).toBe(1);
  });

  it('puts the joined note before the still running note', async () => {
    const { api, call } = await prepare({ intervalMs: 5, limitMs: 30 });
    api.on(ACTIVE_ROUTE, { json: [{ run_id: RUN_ID, agent_id: AGENT_ID, agent_name: 'Security Reviewer' }] });
    api.on(RUN_ROUTE, RUNNING);

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.answer.note.startsWith(`${JOINED_NOTE} `)).toBe(true);
    expect(outcome.answer.note).toMatch(/still running/);
  });

  it('finds an agent by name without case, and a disabled one too', async () => {
    const { api, call } = await prepare();
    api.on('GET /agents', { json: [buildAgent({ enabled: false })] });

    const outcome = await call('run_agent_on_pr', { ...ARGUMENTS, agent: 'security REVIEWER' });

    expect(outcome.isError).toBe(false);
    expect(api.countCalls(START_ROUTE)).toBe(1);
  });

  it('prefers the agent with that id over an agent whose name is that id', async () => {
    const { api, call } = await prepare();
    api.on('GET /agents', { json: [buildAgent({ id: OTHER_AGENT_ID, name: AGENT_ID }), buildAgent()] });

    await call('run_agent_on_pr', { ...ARGUMENTS, agent: AGENT_ID });

    const start = api.requests.find((request) => {
      return request.method === 'POST';
    });
    expect(JSON.parse(start!.body)).toEqual({ agentId: AGENT_ID });
  });

  it('starts nothing for an unknown agent and says to call list_agents', async () => {
    const { api, call } = await prepare();

    const outcome = await call('run_agent_on_pr', { ...ARGUMENTS, agent: 'Nobody' });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('list_agents');
    expect(api.listCalls()).toEqual(['GET /agents']);
  });

  it('starts nothing for a name that two agents have, and says to use the id', async () => {
    const { api, call } = await prepare();
    api.on('GET /agents', { json: [buildAgent(), buildAgent({ id: OTHER_AGENT_ID, name: 'security reviewer' })] });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('list_agents');
    expect(outcome.text).toMatch(/use the id/);
    expect(api.listCalls()).toEqual(['GET /agents']);
  });

  it('starts nothing for an unknown repository and names the imported ones', async () => {
    const { api, call } = await prepare();

    const outcome = await call('run_agent_on_pr', { ...ARGUMENTS, repo: 'acme/missing' });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('acme/web');
    expect(outcome.text).toContain('add it in DevDigest');
    expect(api.listCalls()).toEqual(['GET /agents', 'GET /repos']);
  });

  it('says that no repository is imported yet, and to add one in DevDigest', async () => {
    const { api, call } = await prepare();
    api.on('GET /repos', { json: [] });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(/no repositories are imported/i);
    expect(outcome.text).toMatch(/add (it|one) in DevDigest/);
    expect(api.listCalls()).toEqual(['GET /agents', 'GET /repos']);
  });

  it('starts nothing for an unknown PR and names the 5 highest PR numbers', async () => {
    const { api, call } = await prepare();
    api.on(PULLS_ROUTE, {
      json: [3, 11, 7, 25, 1, 19, 14].map((number) => {
        return { id: `pull-${number}`, number, status: 'reviewed' };
      }),
    });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('GitHub token');
    expect(outcome.text).toContain('50 most recently updated');
    expect(outcome.text.match(/#\d+/g)?.slice(1)).toEqual(['#25', '#19', '#14', '#11', '#7']);
    expect(listStarts(api.listCalls())).toEqual([]);
  });

  it('names no PR numbers when the repository has no pull requests', async () => {
    const { api, call } = await prepare();
    api.on(PULLS_ROUTE, { json: [] });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text.match(/#\d+/g)).toEqual(['#42']);
    expect(listStarts(api.listCalls())).toEqual([]);
  });

  it('refuses an argument it does not know, by name, before any request', async () => {
    const { api, call } = await prepare();

    const outcome = await call('run_agent_on_pr', { ...ARGUMENTS, all: true });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('Unrecognized key: "all"');
    expect(api.requests).toEqual([]);
  });

  it.each([
    { status: 'failed', expected: "the PR's Agent runs tab", asks: false },
    { status: 'cancelled', expected: 'cancelled', asks: true },
  ])('reports a $status run as an error with the run id and without the API text', async ({ status, expected, asks }) => {
    const { api, call } = await prepare();
    api.on(RUN_ROUTE, { json: buildRun({ status, review: null, error: API_SECRET_TEXT }) });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain(RUN_ID);
    expect(outcome.text).toContain(expected);
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(outcome.text.includes(ASK_FIRST_SENTENCE)).toBe(asks);
    expect(outcome.text.endsWith(ASK_FIRST_SENTENCE)).toBe(asks);
  });

  it('names the run id when the review was deleted', async () => {
    const { api, call } = await prepare();
    api.on(RUN_ROUTE, { json: buildRun({ review: null }) });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain(RUN_ID);
    expect(outcome.text).toMatch(/deleted/);
    expect(outcome.text.endsWith(ASK_FIRST_SENTENCE)).toBe(true);
  });

  it('stops at once, with the run id, when the run was deleted', async () => {
    const { api, call } = await prepare();
    api.on(RUN_ROUTE, { status: 404, json: { error: { message: API_SECRET_TEXT } } });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain(RUN_ID);
    expect(outcome.text).toMatch(/deleted/);
    expect(outcome.text.endsWith(ASK_FIRST_SENTENCE)).toBe(true);
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(api.countCalls(RUN_ROUTE)).toBe(1);
  });

  it('returns the result after two failed reads, also when that happens twice', async () => {
    const { api, call } = await prepare();
    const failure = { status: 500, json: {} };
    api.on(RUN_ROUTE, replyInTurn([failure, failure, RUNNING, failure, failure, { json: buildRun() }]));

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(false);
    expect(outcome.answer.status).toBe('done');
    expect(api.countCalls(RUN_ROUTE)).toBe(6);
  });

  it.each([
    { name: 'server errors', reply: { status: 500, json: { error: { message: API_SECRET_TEXT } } } },
    { name: 'rate limits', reply: { status: 429, json: { error: { message: API_SECRET_TEXT } } } },
    { name: 'lost connections', reply: 'drop' as const },
  ])('gives up after three $name in a row, with the run id', async ({ reply }) => {
    const { api, call } = await prepare();
    api.on(RUN_ROUTE, replyInTurn([reply, reply, reply, { json: buildRun() }]));

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain(RUN_ID);
    expect(outcome.text).toContain('get_findings');
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(api.countCalls(START_ROUTE)).toBe(1);
  });

  it.each([
    { name: 'the connection is lost', reply: 'drop' as const },
    { name: 'the API answers 500', reply: { status: 500, json: { error: { message: API_SECRET_TEXT } } } },
    { name: 'the answer has no run', reply: { json: { runs: [] } } },
    { name: 'the answer is not JSON', reply: { raw: API_SECRET_TEXT } },
  ])('says that a review may have started when $name, and does not ask again', async ({ reply }) => {
    const { api, call } = await prepare();
    api.on(START_ROUTE, reply);

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(/may have started/);
    expect(outcome.text).toContain('DevDigest');
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(api.countCalls(START_ROUTE)).toBe(1);
  });

  it('says that a review may have started when the start request times out', async () => {
    const { api, call } = await prepare();
    api.on(START_ROUTE, 'hang');

    // Shorten only the 30 s timeout of the start request.
    const createTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
      return createTimeout(milliseconds === 30_000 ? 200 : milliseconds);
    });
    onTestFinished(() => {
      timeoutSpy.mockRestore();
    });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(timeoutSpy).toHaveBeenCalledWith(30_000);
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(/may have started/);
    expect(api.countCalls(START_ROUTE)).toBe(1);
  });

  it.each([
    { status: 429, expected: /Wait a minute/ },
    { status: 404, expected: /didn't find/ },
    { status: 422, expected: /refused/ },
  ])('does not claim that a review started when the API answers $status', async ({ status, expected }) => {
    const { api, call } = await prepare();
    api.on(START_ROUTE, { status, json: { error: { message: API_SECRET_TEXT } } });

    const outcome = await call('run_agent_on_pr', ARGUMENTS);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(expected);
    expect(outcome.text).not.toMatch(/may have started/);
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(api.countCalls(START_ROUTE)).toBe(1);
  });

  it('stops reading the run when the user stops the call', async () => {
    const { api, client, call } = await prepare({ intervalMs: 5, limitMs: 60_000 });
    let isControlDone = false;
    api.on(RUN_ROUTE, RUNNING);
    api.on(`GET /runs/${OTHER_RUN_ID}`, () => {
      return { json: buildRun({ run_id: OTHER_RUN_ID, status: isControlDone ? 'done' : 'running' }) };
    });
    const controller = new AbortController();

    const stopped = client
      .callTool({ name: 'run_agent_on_pr', arguments: ARGUMENTS }, { signal: controller.signal })
      .catch((error: unknown) => {
        return error;
      });
    await vi.waitFor(() => {
      expect(api.countCalls(RUN_ROUTE)).toBeGreaterThan(2);
    });
    controller.abort();
    await stopped;

    // A second waiting call is the clock: while it reads its run again and again,
    // the stopped one must not read at all.
    api.on(ACTIVE_ROUTE, { json: [{ run_id: OTHER_RUN_ID, agent_id: AGENT_ID, agent_name: 'Security Reviewer' }] });
    const control = call('run_agent_on_pr', ARGUMENTS);
    const waitForControlReads = async (count: number) => {
      await vi.waitFor(() => {
        expect(api.countCalls(`GET /runs/${OTHER_RUN_ID}`)).toBeGreaterThanOrEqual(count);
      });
    };

    await waitForControlReads(2);
    const readsAfterStop = api.countCalls(RUN_ROUTE);
    await waitForControlReads(10);

    expect(api.countCalls(RUN_ROUTE)).toBe(readsAfterStop);

    isControlDone = true;
    await control;
  });

  it('starts no review when the call is stopped during the lookups', async () => {
    const { api, client, call } = await prepare();
    let release: (reply: FakeReply) => void = () => {};
    api.on(ACTIVE_ROUTE, () => {
      return new Promise<FakeReply>((resolve) => {
        release = resolve;
      });
    });
    const controller = new AbortController();

    const stopped = client
      .callTool({ name: 'run_agent_on_pr', arguments: ARGUMENTS }, { signal: controller.signal })
      .catch((error: unknown) => {
        return error;
      });
    await vi.waitFor(() => {
      expect(api.countCalls(ACTIVE_ROUTE)).toBe(1);
    });
    controller.abort();
    await stopped;
    release({ json: [] });

    // A later call does start a review, and it is the only one.
    api.on(ACTIVE_ROUTE, { json: [] });
    await call('run_agent_on_pr', ARGUMENTS);

    expect(api.countCalls(START_ROUTE)).toBe(1);
  });
});
