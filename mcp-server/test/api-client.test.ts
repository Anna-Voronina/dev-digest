import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { ApiClient, ApiError, type ApiErrorKind } from '../src/api-client.js';
import { getStoppedApiUrl, startFakeApi, type FakeReply } from './helpers/api.js';
import { connectClient } from './helpers/client.js';
import {
  API_SECRET_TEXT,
  buildReview,
  PULL_ID,
  REPO_ID,
  RUN_ID,
  RUN_ROUTE,
  serveDefaults,
  START_ROUTE,
} from './helpers/fixtures.js';

async function catchApiError(request: Promise<unknown>): Promise<ApiError> {
  const error = await request.then(
    () => {
      throw new Error('The request did not fail.');
    },
    (reason: unknown) => {
      return reason;
    },
  );
  expect(error).toBeInstanceOf(ApiError);

  return error as ApiError;
}

/** Keeps every request's timeout, and can shorten one of them. */
function spyOnTimeouts(shorten?: number) {
  const createTimeout = AbortSignal.timeout.bind(AbortSignal);
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
    return createTimeout(milliseconds === shorten ? 100 : milliseconds);
  });
  onTestFinished(() => {
    spy.mockRestore();
  });

  return spy;
}

const ERROR_BODY = { error: { code: 'x', message: API_SECRET_TEXT } };

const FAILURES: { name: string; reply: FakeReply; kind: ApiErrorKind; expected: RegExp }[] = [
  { name: 'a lost connection', reply: 'drop', kind: 'no_answer', expected: /didn't answer/ },
  { name: '429', reply: { status: 429, json: ERROR_BODY }, kind: 'rate_limited', expected: /Wait a minute/ },
  { name: '404', reply: { status: 404, json: ERROR_BODY }, kind: 'not_found', expected: /didn't find/ },
  { name: '400', reply: { status: 400, json: ERROR_BODY }, kind: 'refused', expected: /refused/ },
  { name: '403', reply: { status: 403, json: ERROR_BODY }, kind: 'refused', expected: /refused/ },
  { name: '422', reply: { status: 422, json: ERROR_BODY }, kind: 'refused', expected: /refused/ },
  { name: '500', reply: { status: 500, json: ERROR_BODY }, kind: 'failed', expected: /API's log/ },
  { name: '503', reply: { status: 503, json: ERROR_BODY }, kind: 'failed', expected: /API's log/ },
  { name: 'no JSON', reply: { raw: API_SECRET_TEXT }, kind: 'failed', expected: /API's log/ },
  { name: 'a wrong shape', reply: { json: ERROR_BODY }, kind: 'failed', expected: /API's log/ },
];

describe('ApiClient errors', () => {
  it.each(FAILURES)('$name is $kind, and the tool shows none of the API text', async ({ reply, kind, expected }) => {
    const api = await startFakeApi();
    api.on('GET /agents', reply);
    const { call } = await connectClient(api.url);

    const error = await catchApiError(new ApiClient(api.url).listAgents());
    const outcome = await call('list_agents');

    expect(error.kind).toBe(kind);
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(expected);
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    // No exception name and no stack trace line.
    expect(outcome.text).not.toMatch(/Error:|\n\s+at /);
  });

  it('a timeout is no_answer', async () => {
    const api = await startFakeApi();
    api.on('GET /agents', 'hang');
    spyOnTimeouts(10_000);

    const error = await catchApiError(new ApiClient(api.url).listAgents());

    expect(error.kind).toBe('no_answer');
  });

  it.each([
    { name: 'a closed port', getUrl: getStoppedApiUrl },
    {
      // `fetch` refuses this port without connecting.
      name: 'port 9',
      getUrl: async () => {
        return 'http://127.0.0.1:9';
      },
    },
  ])('$name is unreachable', async ({ getUrl }) => {
    const error = await catchApiError(new ApiClient(await getUrl()).listAgents());

    expect(error.kind).toBe('unreachable');
  });

  it.each([
    { tool: 'list_agents', args: {} },
    { tool: 'run_agent_on_pr', args: { repo: 'acme/web', pr: 42, agent: 'Security Reviewer' } },
    { tool: 'get_findings', args: { run_id: RUN_ID } },
    { tool: 'get_findings', args: { repo: 'acme/web', pr: 42 } },
    { tool: 'get_conventions', args: { repo: 'acme/web' } },
  ])('$tool names the address and ./scripts/dev.sh when the API is stopped: $args', async ({ tool, args }) => {
    const apiUrl = await getStoppedApiUrl();
    const { call } = await connectClient(apiUrl);

    const outcome = await call(tool, args);

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain(apiUrl);
    expect(outcome.text).toContain('./scripts/dev.sh');
  });
});

describe('ApiClient requests', () => {
  it('sends the start request with the agent id and without an Origin header', async () => {
    const api = await startFakeApi();
    serveDefaults(api);

    await new ApiClient(api.url).startReview(PULL_ID, 'agent-1');

    expect(api.listCalls()).toEqual([START_ROUTE]);
    expect(JSON.parse(api.requests[0]!.body)).toEqual({ agentId: 'agent-1' });
    expect(api.requests[0]!.headers).not.toHaveProperty('origin');
  });

  it('gives a read 10 s, the PR list 120 s and the start request 30 s', async () => {
    const api = await startFakeApi();
    serveDefaults(api);
    api.on(`GET /repos/${REPO_ID}/conventions`, { json: { candidates: [], last_scan: null } });
    api.on(`GET /pulls/${PULL_ID}/reviews`, { json: [buildReview()] });
    api.on(`GET /pulls/${PULL_ID}/runs`, { json: [] });
    const client = new ApiClient(api.url);
    const timeouts = spyOnTimeouts();
    const readTimeout = async (request: () => Promise<unknown>) => {
      await request();

      return timeouts.mock.lastCall![0];
    };

    const reads = [
      () => {
        return client.listAgents();
      },
      () => {
        return client.listRepos();
      },
      () => {
        return client.getConventions(REPO_ID);
      },
      () => {
        return client.listActiveRuns(PULL_ID);
      },
      () => {
        return client.listReviews(PULL_ID);
      },
      () => {
        return client.listRuns(PULL_ID);
      },
      () => {
        return client.getRun(RUN_ID);
      },
    ];

    for (const read of reads) {
      expect(await readTimeout(read)).toBe(10_000);
    }

    expect(
      await readTimeout(() => {
        return client.listPulls(REPO_ID);
      }),
    ).toBe(120_000);
    expect(
      await readTimeout(() => {
        return client.startReview(PULL_ID, 'agent-1');
      }),
    ).toBe(30_000);
    expect(api.countCalls(RUN_ROUTE)).toBe(1);
  });
});
