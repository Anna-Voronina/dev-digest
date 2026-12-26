/**
 * IntentService with fake ports — when a model is asked, what is retried, what
 * happens when GitHub or the model fails, and that parallel requests share calls.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { PrDetail, PrIntentRecord } from '@devdigest/shared';
import { MockGitHubClient, MockIssueTracker, MockLLMProvider } from '../src/adapters/mocks.js';
import type { IntentStore, PrRefreshStore } from '../src/modules/intent/ports.js';
import { IntentService } from '../src/modules/intent/service.js';
import type { IntentPr, SavedIntent } from '../src/modules/intent/types.js';
import { ConfigError, ExternalServiceError, NotFoundError } from '../src/platform/errors.js';
import { createIntentPr } from './helpers/intent.js';

const WORKSPACE = 'ws-1';
const ANSWER = {
  summary: 'Stops abuse of the public API.',
  in_scope: ['Rate limiting'],
  out_of_scope: ['Authentication'],
  confidence: 'high',
};
const TICKET = { id: 'ENG-12', title: 'TICKET-TITLE', description: 'TICKET-TEXT', state: 'open', url: null };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A service over an in-memory store, with GitHub showing the same PR as the store. */
function createSetup(overrides: Partial<IntentPr> = {}) {
  const pr = createIntentPr({ id: 'pr-1', body: 'DESCRIPTION-TEXT. Closes #1', title: 'TITLE-TEXT', ...overrides });
  let saved: SavedIntent | undefined;
  const store: IntentStore = {
    async findPr(workspaceId, prId) {
      return workspaceId === WORKSPACE && prId === pr.id ? { ...pr } : undefined;
    },
    async findIntent() {
      return saved;
    },
    async saveIntent(_workspaceId, intent) {
      saved = intent;
    },
  };
  const prRefreshes: PrRefreshStore = {
    async saveRefresh(_workspaceId, _prId, refreshed) {
      pr.title = refreshed.title;
      pr.body = refreshed.body ?? null;
      pr.headSha = refreshed.head_sha;
    },
  };
  const detail = { title: pr.title, body: pr.body, head_sha: pr.headSha };
  const githubOptions: { detail: Partial<PrDetail>; files: Record<string, string>; issueError?: Error } = {
    detail,
    files: {},
  };
  const github = new MockGitHubClient(githubOptions);
  const llm = new MockLLMProvider('openai', { structuredBySchema: { PrIntent: ANSWER } });
  const getIssue = vi.spyOn(github, 'getIssue');
  const readTextFile = vi.spyOn(github, 'readTextFile');
  const connections: { tracker: MockIssueTracker | null } = { tracker: null };
  const getGitHub = vi.fn(async () => {
    return github;
  });
  const getLlm = vi.fn(async () => {
    return llm;
  });
  const service = new IntentService({
    store,
    prRefreshes,
    featureModels: {
      async resolve() {
        return { provider: 'openrouter', model: 'deepseek/deepseek-v4-flash' };
      },
    },
    getGitHub,
    getLlm,
    getIssueTracker: async () => {
      return connections.tracker;
    },
  });
  const lines: string[] = [];
  const write = (message: string, data?: unknown) => {
    lines.push(data === undefined ? message : `${message} ${JSON.stringify(data)}`);
  };
  const logger = { info: write, tool: write, result: write };

  return {
    service,
    github,
    githubOptions,
    detail,
    llm,
    getIssue,
    readTextFile,
    getGitHub,
    getLlm,
    connections,
    lines,
    logger,
    readSaved: () => {
      return saved;
    },
    ensure: () => {
      return service.ensureIntent(WORKSPACE, pr.id, logger);
    },
    regenerate: () => {
      return service.regenerate(WORKSPACE, pr.id, logger);
    },
    getState: () => {
      return service.getState(WORKSPACE, pr.id);
    },
  };
}

function findSource(intent: PrIntentRecord | null | undefined, label: string) {
  return intent?.sources.find((source) => {
    return source.label === label;
  });
}

/** A promise the test settles when it wants to. */
function createGate<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });

  return { promise, open };
}

/** Makes the model wait, so that a second request arrives while the first runs. */
function holdModel(llm: MockLLMProvider) {
  const gate = createGate<void>();
  const answer = llm.completeStructured.bind(llm);
  const spy = vi.spyOn(llm, 'completeStructured').mockImplementation(async (request) => {
    await gate.promise;

    return answer(request);
  });

  return { open: gate.open, spy };
}

describe('IntentService.ensureIntent — when a model is asked', () => {
  it('generates once, then reuses the saved intent while the PR is unchanged', async () => {
    const setup = createSetup();

    const first = await setup.ensure();
    const second = await setup.ensure();

    expect(first).toMatchObject({
      pr_id: 'pr-1',
      summary: ANSWER.summary,
      in_scope: ANSWER.in_scope,
      out_of_scope: ANSWER.out_of_scope,
      confidence: 'high',
      provider: 'openrouter',
      model: 'deepseek/deepseek-v4-flash',
    });
    expect(second).toEqual(first);
    expect(setup.llm.calls).toHaveLength(1);
    expect(setup.lines).toContain('PR refreshed from GitHub');
    expect(setup.lines).toContain('Using saved intent (confidence high)');
    expect(
      setup.lines.some((line) => {
        return line.startsWith('Intent call → openrouter/deepseek/deepseek-v4-flash, ~');
      }),
    ).toBe(true);
    expect(setup.lines).toContain('Intent call done: 100 in / 50 out tokens, cost $0.001000, confidence high');
  });

  it.each([
    ['title', { title: 'New title' }],
    ['description', { body: 'New description. Closes #1' }],
    ['newest commit', { head_sha: 'head-2' }],
  ])('generates again after the refresh shows a new %s', async (_name, change) => {
    const setup = createSetup();
    await setup.ensure();

    Object.assign(setup.detail, change);
    await setup.ensure();

    expect(setup.llm.calls).toHaveLength(2);
  });

  it('lets the model only lower the confidence', async () => {
    const setup = createSetup({ body: 'No references here.' });

    expect((await setup.ensure())?.confidence).toBe('medium');
  });
});

describe('IntentService — generations for two versions of a PR', () => {
  /** Starts a generation, changes the PR and starts another. Each waits for its own gate. */
  async function startTwo() {
    const setup = createSetup();
    const gates = [createGate<void>(), createGate<void>()];
    let callCount = 0;
    const spy = vi.spyOn(setup.llm, 'completeStructured').mockImplementation(async (request) => {
      callCount += 1;
      const number = callCount;
      await gates[number - 1]!.promise;

      return {
        data: request.schema.parse({ ...ANSWER, summary: `Answer ${number}` }),
        model: 'm',
        tokensIn: 1,
        tokensOut: 1,
        costUsd: null,
        raw: '',
        attempts: 1,
      };
    });
    const older = setup.regenerate();
    await vi.waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(1);
    });
    setup.detail.head_sha = 'head-2';
    const newer = setup.regenerate();
    await vi.waitFor(() => {
      expect(spy).toHaveBeenCalledTimes(2);
    });

    return { setup, older, newer, gates };
  }

  it('keeps the newer intent when the older generation ends last', async () => {
    const { setup, older, newer, gates } = await startTwo();

    gates[1]!.open();
    await newer;
    gates[0]!.open();
    const state = await older;

    expect(setup.readSaved()?.summary).toBe('Answer 2');
    expect(state).toMatchObject({ is_outdated: false, intent: { summary: 'Answer 2' } });
    expect(setup.lines).toContain('A newer intent is already saved, so this one is not');
  });

  it('replaces the older intent when the generations end in order', async () => {
    const { setup, older, newer, gates } = await startTwo();

    gates[0]!.open();
    await older;
    expect(setup.readSaved()?.summary).toBe('Answer 1');
    gates[1]!.open();
    await newer;

    expect(setup.readSaved()?.summary).toBe('Answer 2');
  });
});

describe('IntentService.ensureIntent — retrying missing sources', () => {
  it('generates again when an unavailable source can now be read', async () => {
    const setup = createSetup();
    setup.githubOptions.issueError = new Error('boom');
    const first = await setup.ensure();
    expect(findSource(first, '#1')).toMatchObject({ status: 'missing', reason: 'unavailable' });
    expect(first?.confidence).toBe('medium');

    delete setup.githubOptions.issueError;
    const second = await setup.ensure();

    expect(findSource(second, '#1')).toMatchObject({ status: 'used', reason: null });
    expect(second?.confidence).toBe('high');
    expect(setup.llm.calls).toHaveLength(2);
    expect(setup.lines).toContain('Retried 1 missing source(s): 1 readable');
  });

  it('keeps the saved intent without a model call while the source stays unavailable', async () => {
    const setup = createSetup({ body: 'Plan: docs/plan.md' });
    const first = await setup.ensure();

    const second = await setup.ensure();

    expect(second).toEqual(first);
    expect(setup.readTextFile).toHaveBeenCalledTimes(2);
    expect(setup.llm.calls).toHaveLength(1);
  });

  it('gives a slow source 10 seconds, then keeps the saved intent', async () => {
    const setup = createSetup();
    setup.githubOptions.issueError = new Error('boom');
    const first = await setup.ensure();
    setup.getIssue.mockImplementation(() => {
      return new Promise(() => {});
    });
    vi.useFakeTimers();

    let result: PrIntentRecord | null | undefined;
    void setup.ensure().then((intent) => {
      result = intent;
    });
    await vi.advanceTimersByTimeAsync(9_000);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_500);

    expect(result).toEqual(first);
    expect(setup.llm.calls).toHaveLength(1);
  });

  it('never asks again for another repository, an unsupported link or a source over the limit', async () => {
    const setup = createSetup({
      body: '#1 #2 #3 #4 #5 #6 other/repo#9 https://example.com/spec',
    });
    await setup.ensure();
    expect(setup.getIssue).toHaveBeenCalledTimes(5);

    await setup.ensure();

    expect(setup.getIssue).toHaveBeenCalledTimes(5);
    expect(setup.readTextFile).not.toHaveBeenCalled();
    expect(setup.llm.calls).toHaveLength(1);
  });

  it('reads a ticket only once a tracker is connected', async () => {
    const setup = createSetup({ body: 'Closes ENG-12' });
    const first = await setup.ensure();
    expect(findSource(first, 'ENG-12')).toMatchObject({ status: 'missing', reason: 'not_connected' });

    await setup.ensure();
    expect(setup.llm.calls).toHaveLength(1);

    const tracker = new MockIssueTracker({ tickets: { 'ENG-12': TICKET } });
    setup.connections.tracker = tracker;
    const third = await setup.ensure();

    expect(tracker.requestedIds).toEqual(['ENG-12']);
    expect(findSource(third, 'ENG-12')).toMatchObject({ kind: 'ticket', status: 'used' });
    expect(setup.llm.calls).toHaveLength(2);
    expect(JSON.stringify(setup.llm.calls[1]!.req, ['messages', 'role', 'content'])).toContain('TICKET-TEXT');
  });

  it.each([
    ['unknown to the tracker', new MockIssueTracker()],
    ['refused by the tracker', new MockIssueTracker({ error: new ExternalServiceError('Linear refused') })],
  ])('lists a ticket that is %s as unavailable', async (_name, tracker) => {
    const setup = createSetup({ body: 'Closes ENG-12' });
    setup.connections.tracker = tracker;

    expect(findSource(await setup.ensure(), 'ENG-12')).toMatchObject({
      status: 'missing',
      reason: 'unavailable',
    });
  });
});

describe('IntentService.ensureIntent — failures never reach the review', () => {
  it('uses the saved intent when a retry works but generating fails', async () => {
    const setup = createSetup();
    setup.githubOptions.issueError = new Error('boom');
    const first = await setup.ensure();
    delete setup.githubOptions.issueError;
    vi.spyOn(setup.llm, 'completeStructured').mockRejectedValue(new Error('down'));

    await expect(setup.ensure()).resolves.toEqual(first);
    expect(setup.lines.join('\n')).toContain('using the saved one');
  });

  it.each([
    ['there is none', false],
    ['the saved one is outdated', true],
  ])('returns null and logs why when %s and generating fails', async (_name, hasSaved) => {
    const setup = createSetup();

    if (hasSaved) {
      await setup.ensure();
      setup.detail.head_sha = 'head-2';
    }

    vi.spyOn(setup.llm, 'completeStructured').mockRejectedValue(new Error('down'));

    await expect(setup.ensure()).resolves.toBeNull();
    expect(
      setup.lines.some((line) => {
        return line.startsWith('Review runs without intent: ');
      }),
    ).toBe(true);
  });

  it('treats an empty summary as a failure', async () => {
    const setup = createSetup();
    vi.spyOn(setup.llm, 'completeStructured').mockResolvedValue({
      data: { ...ANSWER, summary: '   ' },
      model: 'm',
      tokensIn: 1,
      tokensOut: 1,
      costUsd: null,
      raw: '',
      attempts: 1,
    });

    await expect(setup.ensure()).resolves.toBeNull();
    expect(setup.readSaved()).toBeUndefined();
  });

  it('uses the saved PR data when GitHub fails', async () => {
    const setup = createSetup();
    setup.getGitHub.mockRejectedValue(new ConfigError('GITHUB_TOKEN is not configured'));

    const intent = await setup.ensure();

    expect(intent?.summary).toBe(ANSWER.summary);
    expect(findSource(intent, '#1')).toMatchObject({ reason: 'unavailable' });
    expect(setup.lines).toContain('PR refresh skipped (GITHUB_TOKEN is not configured), using saved data');
  });

  it('uses the saved PR data when GitHub takes longer than 30 seconds', async () => {
    const setup = createSetup({ body: 'No references.' });
    vi.spyOn(setup.github, 'getPullRequest').mockImplementation(() => {
      return new Promise(() => {});
    });
    vi.useFakeTimers();

    let result: PrIntentRecord | null | undefined;
    void setup.ensure().then((intent) => {
      result = intent;
    });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(setup.llm.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_500);

    expect(result?.summary).toBe(ANSWER.summary);
  });
});

describe('IntentService — parallel requests share one call', () => {
  it('prepares once for two reviews started together and reports it as generating', async () => {
    const setup = createSetup();
    const model = holdModel(setup.llm);

    const first = setup.ensure();
    const second = setup.ensure();
    const during = await setup.getState();
    model.open();
    const [firstIntent, secondIntent] = await Promise.all([first, second]);

    expect(during.is_generating).toBe(true);
    expect(secondIntent).toEqual(firstIntent);
    expect(model.spy).toHaveBeenCalledTimes(1);
    expect((await setup.getState()).is_generating).toBe(false);
  });

  it.each([
    ['regenerate during a review', ['ensure', 'regenerate'] as const],
    ['a review during regenerate', ['regenerate', 'ensure'] as const],
  ])('makes one model call for %s', async (_name, [first, second]) => {
    const setup = createSetup();
    const model = holdModel(setup.llm);

    const running = setup[first]();
    await vi.waitFor(() => {
      expect(model.spy).toHaveBeenCalled();
    });
    const joining = setup[second]();
    await vi.waitFor(() => {
      expect(setup.lines).toContain('Waiting for the intent already being generated');
    });
    model.open();
    await Promise.all([running, joining]);

    expect(model.spy).toHaveBeenCalledTimes(1);
  });
});

describe('IntentService.regenerate and getState', () => {
  it('generates also when the saved intent is current', async () => {
    const setup = createSetup();
    await setup.ensure();

    const state = await setup.regenerate();

    expect(state).toMatchObject({ is_outdated: false, is_generating: false });
    expect(state.intent?.summary).toBe(ANSWER.summary);
    expect(setup.llm.calls).toHaveLength(2);
  });

  it('reports no intent without calling GitHub or a model', async () => {
    const setup = createSetup();

    expect(await setup.getState()).toEqual({ intent: null, is_outdated: false, is_generating: false });
    expect(setup.getGitHub).not.toHaveBeenCalled();
    expect(setup.getLlm).not.toHaveBeenCalled();
  });

  it('keeps the config error of a missing model key and reads no source', async () => {
    const setup = createSetup();
    setup.getLlm.mockRejectedValue(new ConfigError('OPENROUTER_API_KEY is not configured'));

    await expect(setup.regenerate()).rejects.toMatchObject({ code: 'config_error', statusCode: 500 });
    expect(setup.getIssue).not.toHaveBeenCalled();
  });

  it('turns a provider error into a 502 without its text and keeps the saved intent', async () => {
    const setup = createSetup();
    const first = await setup.ensure();
    vi.spyOn(setup.llm, 'completeStructured').mockRejectedValue(
      Object.assign(new Error('401 bad key sk-SECRET-KEY for TITLE-TEXT'), { status: 401 }),
    );

    const error = await setup.regenerate().catch((thrown: unknown) => {
      return thrown;
    });

    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error).toMatchObject({ statusCode: 502, details: undefined });
    expect((error as Error).message).not.toMatch(/sk-SECRET-KEY|TITLE-TEXT|bad key/);
    expect((await setup.getState()).intent).toEqual(first);
  });

  it('gives up on a stalled model after 90 seconds with a 502', async () => {
    const setup = createSetup({ body: 'No references.' });
    vi.spyOn(setup.llm, 'completeStructured').mockImplementation(() => {
      return new Promise(() => {});
    });
    vi.useFakeTimers();

    let failure: unknown;
    void setup.regenerate().catch((error: unknown) => {
      failure = error;
    });
    await vi.advanceTimersByTimeAsync(89_000);
    expect(failure).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_500);

    expect(failure).toMatchObject({ statusCode: 502 });
  });

  it('refuses a PR of another workspace', async () => {
    const setup = createSetup();

    await expect(setup.service.getState('other', 'pr-1')).rejects.toBeInstanceOf(NotFoundError);
    await expect(setup.service.regenerate('other', 'pr-1', setup.logger)).rejects.toBeInstanceOf(NotFoundError);
    expect(setup.getGitHub).not.toHaveBeenCalled();
    expect(setup.getLlm).not.toHaveBeenCalled();
  });
});

describe('IntentService — log lines', () => {
  it('names sources and sizes but never PR text, source text or a provider message', async () => {
    const setup = createSetup({ body: 'DESCRIPTION-TEXT. Closes #1, resolves ENG-12, implements ENG-13. docs/plan.md' });
    setup.githubOptions.files['docs/plan.md'] = 'DOCUMENT-TEXT';
    setup.getIssue.mockResolvedValue({ number: 1, title: 'ISSUE-TITLE', body: 'ISSUE-BODY', state: 'open' });
    setup.connections.tracker = new MockIssueTracker({ tickets: { 'ENG-12': TICKET } });
    await setup.ensure();

    setup.getGitHub.mockRejectedValue(new Error('GITHUB-MESSAGE ghp_SECRET'));
    vi.spyOn(setup.llm, 'completeStructured').mockRejectedValue(new Error('PROVIDER-MESSAGE sk-SECRET'));
    await setup.ensure();

    const log = setup.lines.join('\n');
    expect(log).toContain('Intent sources: ');
    expect(log).toContain('docs/plan.md');
    expect(log).toContain('ENG-12');
    expect(log).not.toMatch(
      /TITLE-TEXT|DESCRIPTION-TEXT|DOCUMENT-TEXT|ISSUE-TITLE|ISSUE-BODY|TICKET-TITLE|TICKET-TEXT|MESSAGE|SECRET|@@/,
    );
  });
});
