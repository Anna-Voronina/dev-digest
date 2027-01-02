/**
 * BriefService with fake ports: when a model is asked, what happens when GitHub, a fact or
 * the model fails, what parallel requests share, what is saved and what the log gets.
 */
import { APIConnectionError as AnthropicConnectionError } from '@anthropic-ai/sdk';
import { APIConnectionError as OpenAIConnectionError } from 'openai';
import { describe, it, expect, vi, afterEach } from 'vitest';
import type {
  BlastRadiusResponse,
  PrDetail,
  PrIntentState,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';
import { MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { BRIEF_SCHEMA_NAME } from '../src/modules/brief/constants.js';
import type { BriefStore, DocumentsReader } from '../src/modules/brief/ports.js';
import { BriefService } from '../src/modules/brief/service.js';
import type { BriefPr, SavedBrief } from '../src/modules/brief/types.js';
import { AppError, ConfigError, NotFoundError } from '../src/platform/errors.js';
import { TimeoutError } from '../src/platform/resilience.js';

const WORKSPACE = 'ws-1';
const PR_ID = 'abc-def';
const PATCH = '@@ -1,2 +1,3 @@\n context\n+added\n more';
const ANSWER = {
  summary: 'Limits the public API.',
  risks: [{ kind: 'security', title: 'Bypass', explanation: 'Check it.', severity: 'high', file_refs: ['src/a.ts'] }],
  review_focus: [{ file: 'src/a.ts', line: 2, reason: 'Check the limit.' }],
};
const UNPICK = 'Try again, or pick another model in Settings → Feature Models.';
const UNREACHED =
  "The model openrouter/deepseek/deepseek-v4-flash couldn't be reached. Check your internet connection and try again.";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A promise the test settles when it wants to. */
function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });

  return { promise, resolve, reject };
}

/** Waits for the queued microtasks of the service. */
async function flushPromises(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

function createMap(overrides: Partial<BlastRadiusResponse> = {}): BlastRadiusResponse {
  return {
    changed_symbols: [],
    downstream: [
      {
        symbol: 'limit',
        file: 'src/a.ts',
        kind: 'function',
        caller_count: 1,
        callers: [{ name: 'router', file: 'src/caller.ts', line: 8 }],
        endpoints_affected: ['GET /ENDPOINT-OF-THE-MAP'],
        crons_affected: ['CRON-OF-THE-MAP'],
      } as unknown as BlastRadiusResponse['downstream'][number],
    ],
    summary: 'MAP-SUMMARY',
    totals: { symbols: 1, callers: 1, endpoints: 1, crons: 1 },
    degraded: false,
    reason: null,
    indexed_sha: 'indexed-1',
    coverage: { files_total: 1, files_saved: 1, files_not_indexed: 0 },
    ...overrides,
  };
}

function createPr(overrides: Partial<BriefPr> = {}): BriefPr {
  return {
    id: PR_ID,
    number: 7,
    title: 'TITLE-TEXT',
    body: 'DESCRIPTION-TEXT',
    branch: 'feat/x',
    base: 'main',
    headSha: 'head-1',
    filesCount: 1,
    repo: { id: 'repo-1', owner: 'Acme', name: 'Payments', defaultBranch: 'main', clonePath: '/clone' },
    files: [{ path: 'src/a.ts', patch: PATCH, additions: 1, deletions: 0 }],
    ...overrides,
  };
}

/** A service over an in-memory store, with GitHub showing the same PR as the store. */
function createSetup(overrides: Partial<BriefPr> = {}) {
  const pr = createPr(overrides);
  let saved: SavedBrief | undefined;
  const store: BriefStore = {
    async findPr(workspaceId, prId) {
      return workspaceId === WORKSPACE && prId.toLowerCase() === pr.id ? { ...pr } : undefined;
    },
    async findBrief() {
      return saved;
    },
    async saveBrief(_workspaceId, _prId, brief) {
      saved = brief;
    },
  };
  const saveBrief = vi.spyOn(store, 'saveBrief');
  const detail: Partial<PrDetail> = {
    title: pr.title,
    body: pr.body,
    head_sha: pr.headSha,
    files: pr.files.map((file) => ({ ...file })),
    files_count: pr.filesCount,
  };
  const github = new MockGitHubClient({ detail });
  const getPullRequest = vi.spyOn(github, 'getPullRequest');
  const getIssue = vi.spyOn(github, 'getIssue');
  const getGitHub = vi.fn(async () => github);
  const llm = new MockLLMProvider('openai', { structuredBySchema: { [BRIEF_SCHEMA_NAME]: ANSWER } });
  const completeStructured = vi.spyOn(llm, 'completeStructured');
  const getLlm = vi.fn(async () => llm);
  const readIntent = vi.fn(async (): Promise<PrIntentState> => {
    return { intent: null, is_outdated: false, is_generating: false };
  });
  const readMap = vi.fn(async () => createMap());
  const readDocuments = vi.fn<DocumentsReader['loadEnabledAgentsDocuments']>(async () => {
    return { sent: [{ path: 'docs/api.md', text: 'DOCUMENT-TEXT' }], skipped: [] };
  });
  const service = new BriefService({
    store,
    prRefreshes: {
      async saveRefresh(_workspaceId, _prId, refreshed) {
        pr.title = refreshed.title;
        pr.body = refreshed.body ?? null;
        pr.headSha = refreshed.head_sha;
        pr.files = refreshed.files.map((file) => ({ ...file, patch: file.patch ?? null }));
        pr.filesCount = refreshed.files_count;
      },
    },
    featureModels: {
      async resolve() {
        return { provider: 'openrouter', model: 'deepseek/deepseek-v4-flash' };
      },
    },
    intents: { getState: readIntent },
    blast: { getBlastRadius: readMap },
    documents: { loadEnabledAgentsDocuments: readDocuments },
    getGitHub,
    getLlm,
  });
  const log: { level: 'info' | 'warn'; details: object; message: string }[] = [];
  const logger = {
    info: (details: object, message: string) => {
      log.push({ level: 'info', details, message });
    },
    warn: (details: object, message: string) => {
      log.push({ level: 'warn', details, message });
    },
  };

  return {
    pr,
    detail,
    store,
    saveBrief,
    getPullRequest,
    getIssue,
    getGitHub,
    llm,
    completeStructured,
    getLlm,
    readIntent,
    readMap,
    readDocuments,
    service,
    log,
    readSaved: () => saved,
    generate: (prId: string = PR_ID) => service.generate(WORKSPACE, prId, logger),
    getState: (prId: string = PR_ID) => service.getState(WORKSPACE, prId),
    readRequest: (call = 0) => completeStructured.mock.calls[call]![0] as StructuredRequest<unknown>,
    readPrompt: () => {
      return (completeStructured.mock.calls[0]![0] as StructuredRequest<unknown>).messages
        .map((message) => message.content)
        .join('\n');
    },
  };
}

/** Makes the next model call wait until the test lets it answer. */
function holdModel(setup: ReturnType<typeof createSetup>, summary = ANSWER.summary) {
  const gate = createDeferred();
  setup.completeStructured.mockImplementationOnce(async <T>(): Promise<StructuredResult<T>> => {
    await gate.promise;

    return {
      data: { ...ANSWER, summary } as T,
      model: 'm',
      tokensIn: 10,
      tokensOut: 5,
      costUsd: 0.5,
      raw: '',
      attempts: 1,
    };
  });

  return gate;
}

async function catchError(promise: Promise<unknown>): Promise<AppError> {
  return promise.then(
    () => {
      throw new Error('Expected the call to fail');
    },
    (error: unknown) => error as AppError,
  );
}

describe('BriefService: one generation', () => {
  it('collects the facts of the refreshed PR, asks once, saves and returns the brief (AC-22, AC-24, AC-28)', async () => {
    const setup = createSetup();
    setup.detail.title = 'REFRESHED-TITLE';
    setup.detail.head_sha = 'head-2';
    setup.readIntent.mockResolvedValue({
      intent: { summary: 'INTENT-SUMMARY', in_scope: ['IN-SCOPE'], out_of_scope: ['OUT-SCOPE'], confidence: 'high' },
      is_outdated: true,
      is_generating: false,
    } as PrIntentState);

    const state = await setup.generate();

    expect(setup.completeStructured).toHaveBeenCalledTimes(1);
    expect(setup.readRequest()).toMatchObject({
      model: 'deepseek/deepseek-v4-flash',
      schemaName: BRIEF_SCHEMA_NAME,
      maxRetries: 0,
      temperature: 0,
      maxTokens: 8_000,
    });
    expect(setup.getLlm).toHaveBeenCalledWith('openrouter');
    for (const text of ['REFRESHED-TITLE', 'INTENT-SUMMARY', 'IN-SCOPE', 'MAP-SUMMARY', 'src/caller.ts: 8', 'DOCUMENT-TEXT']) {
      expect(setup.readPrompt()).toContain(text);
    }
    expect(state).toMatchObject({
      is_outdated: false,
      is_generating: false,
      brief: {
        ...ANSWER,
        risks_named: 1,
        review_focus_named: 1,
        gaps: [{ input: 'intent', reason: 'outdated', label: null, included: null, total: null }],
        map_files: [],
        head_sha: 'head-2',
        indexed_sha: 'indexed-1',
        provider: 'openrouter',
        model: 'deepseek/deepseek-v4-flash',
        tokens_in: 100,
        tokens_out: 50,
        cost_usd: 0.001,
      },
    });
    expect(await setup.getState()).toEqual(state);
  });

  it('sends no line of the diff, no code of a hunk header, and no endpoint or cron job of the map (AC-29, AC-28)', async () => {
    const patch = '@@ -1,3 +1,3 @@ function HUNKHEADERWORD() {\n UNCHANGEDWORD\n-REMOVEDWORD\n+ADDEDWORD';
    const setup = createSetup({ files: [{ path: 'src/a.ts', patch, additions: 1, deletions: 1 }] });

    await setup.generate();

    const prompt = setup.readPrompt();
    expect(prompt).toContain('src/a.ts (core, +1 -1) lines 2');
    const everything = `${prompt}\n${JSON.stringify(setup.log)}\n${JSON.stringify(setup.readSaved())}`;
    for (const word of ['HUNKHEADERWORD', 'UNCHANGEDWORD', 'REMOVEDWORD', 'ADDEDWORD', 'ENDPOINT-OF-THE-MAP', 'CRON-OF-THE-MAP']) {
      expect(everything).not.toContain(word);
    }
  });

  it('writes one log line before the call and one after it, without a text of a fact or of the answer (AC-50, AC-51)', async () => {
    const setup = createSetup();
    const gate = holdModel(setup, 'ANSWER-SUMMARY-TEXT');

    const running = setup.generate();
    await flushPromises();
    const before = [...setup.log];
    gate.resolve();
    await running;

    expect(before).toHaveLength(1);
    expect(before[0]!.details).toMatchObject({
      prId: PR_ID,
      provider: 'openrouter',
      model: 'deepseek/deepseek-v4-flash',
      limit: 8_000,
      totalTokens: expect.any(Number),
      parts: expect.arrayContaining([{ name: 'title', tokens: expect.any(Number) }]),
    });
    expect(before[0]!.message).toMatch(/^brief: calling openrouter\/deepseek\/deepseek-v4-flash, ~\d+ of 8000 tokens: system ~/);
    expect(setup.log).toHaveLength(2);
    expect(setup.log[1]!.details).toEqual({
      prId: PR_ID,
      tokensIn: 10,
      tokensOut: 5,
      costUsd: 0.5,
      removedRisks: 0,
      removedFocusItems: 0,
      correctedLines: 0,
    });
    const text = JSON.stringify(setup.log);
    for (const word of ['TITLE-TEXT', 'DESCRIPTION-TEXT', 'DOCUMENT-TEXT', 'MAP-SUMMARY', 'ANSWER-SUMMARY-TEXT', 'docs/api.md', 'src/a.ts']) {
      expect(text).not.toContain(word);
    }
  });

  it('counts the removed risks and items and the corrected lines in the log (AC-50)', async () => {
    const setup = createSetup();
    setup.completeStructured.mockResolvedValue({
      data: {
        summary: 's',
        risks: [{ ...ANSWER.risks[0]!, file_refs: ['invented.ts'] }],
        review_focus: [{ file: 'invented.ts', line: 1, reason: 'r' }, { file: 'src/a.ts', line: 99, reason: 'r' }],
      },
      model: 'm',
      tokensIn: 1,
      tokensOut: 1,
      costUsd: null,
      raw: '',
      attempts: 1,
    });

    await setup.generate();

    expect(setup.log.at(-1)!.details).toMatchObject({ removedRisks: 1, removedFocusItems: 1, correctedLines: 1 });
  });

  it('saves unknown tokens and cost when the provider reports no usage (AC-8)', async () => {
    const setup = createSetup();
    setup.completeStructured.mockResolvedValue({
      data: ANSWER,
      model: 'm',
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
      raw: '',
      attempts: 1,
    });

    const state = await setup.generate();

    expect(state.brief).toMatchObject({ tokens_in: null, tokens_out: null, cost_usd: null });
  });

  it('generates the brief and names each fact that could not be read (AC-9, AC-32)', async () => {
    const setup = createSetup();
    setup.readIntent.mockRejectedValue(new Error('db'));
    setup.readMap.mockRejectedValue(new Error('db'));
    setup.readDocuments.mockRejectedValue(new Error('disk'));

    const state = await setup.generate();

    expect(state.brief!.gaps.map(({ input, reason, label }) => [input, reason, label])).toEqual([
      ['intent', 'missing', null],
      ['blast', 'missing', null],
      ['document', 'missing', null],
    ]);
    expect(state.brief!.indexed_sha).toBeNull();
  });

  it('keeps a risk and an item about a file that left the list or a caller file that was cut (AC-37, AC-38, AC-55)', async () => {
    const files = Array.from({ length: 100 }, (_, index) => {
      return { path: `src/${'long-folder-name/'.repeat(30)}file-${String(index).padStart(3, '0')}.ts`, patch: PATCH, additions: 1, deletions: 0 };
    });
    const callers = Array.from({ length: 30 }, (_, index) => {
      return { name: 'c', file: `src/${'caller-folder/'.repeat(20)}caller-${index}.ts`, line: 8 };
    });
    const setup = createSetup({ files, filesCount: 100 });
    const map = createMap();
    map.downstream[0] = { ...map.downstream[0]!, callers, caller_count: callers.length };
    setup.readMap.mockResolvedValue(map);
    const lostFile = files[0]!.path;
    const lostCaller = callers.at(-1)!.file;
    setup.completeStructured.mockResolvedValue({
      data: {
        summary: 's',
        risks: [{ ...ANSWER.risks[0]!, file_refs: [lostFile, lostCaller] }],
        review_focus: [{ file: lostFile, line: 2, reason: 'r' }, { file: lostCaller, line: 8, reason: 'r' }],
      },
      model: 'm',
      tokensIn: 1,
      tokensOut: 1,
      costUsd: null,
      raw: '',
      attempts: 1,
    });

    const state = await setup.generate();

    const prompt = setup.readPrompt();
    expect(prompt).not.toContain(lostFile);
    expect(prompt).not.toContain(lostCaller);
    expect(state.brief!.risks[0]!.file_refs).toEqual([lostFile, lostCaller]);
    expect(state.brief!.review_focus.map((item) => item.file)).toEqual([lostFile, lostCaller]);
    expect(state.brief!.map_files).toEqual([lostCaller]);
  });

  it('refuses an unknown PR and one of another workspace (AC-48)', async () => {
    const setup = createSetup();

    await expect(setup.generate('other')).rejects.toBeInstanceOf(NotFoundError);
    await expect(setup.service.getState('ws-2', PR_ID)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setup.getState('other')).rejects.toBeInstanceOf(NotFoundError);
    expect(setup.completeStructured).not.toHaveBeenCalled();
  });
});

describe('BriefService: GitHub and the linked issue', () => {
  it.each([
    {
      name: 'fails',
      breakGitHub: (setup: ReturnType<typeof createSetup>) => {
        setup.getPullRequest.mockRejectedValue(new Error('boom'));
      },
    },
    {
      name: 'has no token',
      breakGitHub: (setup: ReturnType<typeof createSetup>) => {
        setup.getGitHub.mockRejectedValue(new ConfigError('GITHUB_TOKEN is not configured'));
      },
    },
  ])('uses the saved PR when GitHub $name (AC-23)', async ({ breakGitHub }) => {
    const setup = createSetup();
    setup.detail.title = 'NEVER-SAVED';
    breakGitHub(setup);

    const state = await setup.generate();

    expect(setup.readPrompt()).toContain('TITLE-TEXT');
    expect(setup.readPrompt()).not.toContain('NEVER-SAVED');
    expect(state.brief!.summary).toBe(ANSWER.summary);
  });

  it('waits 30 seconds for GitHub and then uses the saved PR (AC-23)', async () => {
    vi.useFakeTimers();
    const setup = createSetup();
    setup.getPullRequest.mockReturnValue(new Promise(() => {}));

    const running = setup.generate();
    await vi.advanceTimersByTimeAsync(29_999);
    const callsBefore = setup.completeStructured.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1);
    const state = await running;

    expect(callsBefore).toBe(0);
    expect(state.brief!.summary).toBe(ANSWER.summary);
  });

  it.each([
    { name: 'the one after a closing word comes first', body: 'Follow-up to #5. Closes #12', loaded: [12] },
    { name: 'without a closing word, the first one in the text', body: 'See #5 and #12', loaded: [5] },
    { name: 'none of another repository', body: 'Closes other/repo#12', loaded: [] },
    { name: 'none without a mention', body: 'No issue here', loaded: [] },
  ])('loads at most one linked issue: $name (AC-28)', async ({ body, loaded }) => {
    const setup = createSetup({ body });

    await setup.generate();

    expect(setup.getIssue.mock.calls.map((call) => call[1])).toEqual(loaded);
    for (const number of loaded) {
      expect(setup.readPrompt()).toContain(`Issue #${number}`);
    }
  });

  it('generates without an issue that fails, names it and tries no other one (AC-59, AC-9)', async () => {
    const setup = createSetup({ body: 'Closes #12, after #5' });
    setup.getIssue.mockRejectedValue(new Error('not found'));

    const state = await setup.generate();

    expect(setup.getIssue).toHaveBeenCalledTimes(1);
    expect(state.brief!.gaps).toContainEqual({ input: 'issue', reason: 'missing', label: '#12', included: null, total: null });
  });

  it('waits 10 seconds for the linked issue (AC-59)', async () => {
    vi.useFakeTimers();
    const setup = createSetup({ body: 'Closes #12' });
    setup.getIssue.mockReturnValue(new Promise(() => {}));

    const running = setup.generate();
    await vi.advanceTimersByTimeAsync(9_999);
    const callsBefore = setup.completeStructured.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1);
    const state = await running;

    expect(callsBefore).toBe(0);
    expect(state.brief!.gaps).toContainEqual(expect.objectContaining({ input: 'issue', reason: 'missing' }));
  });
});

describe('BriefService: requests at the same time, and saving', () => {
  it('answers two requests for one version with one call, also with an id in upper case (AC-26)', async () => {
    const setup = createSetup();
    const gate = holdModel(setup);

    const first = setup.generate(PR_ID.toUpperCase());
    const second = setup.generate(PR_ID);
    await flushPromises();
    const stateWhileRunning = await setup.getState(PR_ID.toUpperCase());
    const otherSpelling = await setup.getState(PR_ID);
    gate.resolve();
    const [firstState, secondState] = await Promise.all([first, second]);

    expect(stateWhileRunning.is_generating).toBe(true);
    expect(otherSpelling.is_generating).toBe(true);
    expect(setup.completeStructured).toHaveBeenCalledTimes(1);
    expect(setup.saveBrief).toHaveBeenCalledTimes(1);
    expect(firstState.brief).toEqual(secondState.brief);
  });

  it('starts no second call when the refresh of the second request ends after the first generation (AC-26)', async () => {
    const setup = createSetup();
    const gate = holdModel(setup);
    const slowRefresh = createDeferred();
    const detail = await new MockGitHubClient({ detail: setup.detail }).getPullRequest({ owner: 'a', name: 'b' }, 7);

    const first = setup.generate();
    await flushPromises();
    setup.getPullRequest.mockImplementationOnce(async () => {
      await slowRefresh.promise;

      return detail;
    });
    const second = setup.generate();
    await flushPromises();
    gate.resolve();
    await first;
    slowRefresh.resolve();
    const secondState = await second;

    expect(setup.getPullRequest).toHaveBeenCalledTimes(2);
    expect(setup.completeStructured).toHaveBeenCalledTimes(1);
    expect(secondState.brief!.summary).toBe(ANSWER.summary);
  });

  it('gives both requests the same error of one shared call (AC-26)', async () => {
    const setup = createSetup();
    const gate = createDeferred<never>();
    setup.completeStructured.mockReturnValue(gate.promise);

    const first = catchError(setup.generate());
    const second = catchError(setup.generate());
    await flushPromises();
    gate.reject(new Error('boom'));
    const [firstError, secondError] = await Promise.all([first, second]);

    expect(setup.completeStructured).toHaveBeenCalledTimes(1);
    expect(secondError).toBe(firstError);
    expect((await setup.getState()).is_generating).toBe(false);
  });

  it('keeps the newer brief when an older generation ends last (AC-45)', async () => {
    const setup = createSetup();
    const older = holdModel(setup, 'OLDER');
    const newer = holdModel(setup, 'NEWER');

    const first = setup.generate();
    await flushPromises();
    setup.detail.head_sha = 'head-2';
    const second = setup.generate();
    await flushPromises();
    newer.resolve();
    await second;
    older.resolve();
    await first;

    expect(setup.completeStructured).toHaveBeenCalledTimes(2);
    expect(setup.readSaved()).toMatchObject({ summary: 'NEWER', head_sha: 'head-2' });
  });

  it('saves a brief for the old commit when a new one arrives meanwhile, and shows it as outdated (AC-43)', async () => {
    const setup = createSetup();
    const gate = holdModel(setup);

    const running = setup.generate();
    await flushPromises();
    setup.pr.headSha = 'head-2';
    gate.resolve();
    const state = await running;

    expect(state.brief!.head_sha).toBe('head-1');
    expect(state.is_outdated).toBe(true);
  });

  it.each([
    { name: 'title', change: (pr: BriefPr) => (pr.title = 'Other') },
    { name: 'description', change: (pr: BriefPr) => (pr.body = 'Other') },
    { name: 'newest commit', change: (pr: BriefPr) => (pr.headSha = 'head-9') },
  ])('counts the brief as outdated after a new $name (AC-43)', async ({ change }) => {
    const setup = createSetup();
    await setup.generate();
    const before = await setup.getState();

    change(setup.pr);
    const after = await setup.getState();

    expect(before.is_outdated).toBe(false);
    expect(after).toMatchObject({ is_outdated: true, brief: before.brief });
  });

  it('says it is generating while GitHub is refreshed, and not after the answer (AC-25)', async () => {
    const setup = createSetup();
    const refresh = createDeferred<never>();
    setup.getPullRequest.mockReturnValueOnce(refresh.promise);

    const running = setup.generate();
    await flushPromises();
    const during = await setup.getState();
    refresh.reject(new Error('boom'));
    const answer = await running;

    expect(during).toEqual({ brief: null, is_outdated: false, is_generating: true });
    expect(answer.is_generating).toBe(false);
  });

  it('never answers the old brief together with "not generating" when one is saved during the read (AC-25)', async () => {
    const setup = createSetup();
    const gate = holdModel(setup, 'NEW-BRIEF');
    const running = setup.generate();
    await flushPromises();
    const slowRead = createDeferred();
    const findBrief = setup.store.findBrief;
    vi.spyOn(setup.store, 'findBrief').mockImplementationOnce(async () => {
      // The database answers with what it had when the query began.
      const old = await findBrief(WORKSPACE, PR_ID);
      await slowRead.promise;

      return old;
    });

    const reading = setup.getState();
    await flushPromises();
    gate.resolve();
    await running;
    slowRead.resolve();
    const state = await reading;

    expect(state).toEqual({ brief: null, is_outdated: false, is_generating: true });
  });
});

describe('BriefService: failures', () => {
  async function expectNothingSaved(setup: ReturnType<typeof createSetup>) {
    expect(setup.saveBrief).not.toHaveBeenCalled();
    expect(await setup.getState()).toEqual({ brief: null, is_outdated: false, is_generating: false });
  }

  it.each([
    { name: 'the answer has another form', answer: { summary: 'only a summary' } },
    { name: 'the summary is blank', answer: { ...ANSWER, summary: '   ' } },
  ])('asks once and saves nothing when $name (AC-24, AC-46)', async ({ answer }) => {
    const setup = createSetup();
    const llm = new MockLLMProvider('openai', { structuredBySchema: { [BRIEF_SCHEMA_NAME]: answer } });
    setup.getLlm.mockResolvedValue(llm);

    const error = await catchError(setup.generate());

    expect(llm.calls).toHaveLength(1);
    expect(error).toMatchObject({
      code: 'external_service_error',
      statusCode: 502,
      message: `The model openrouter/deepseek/deepseek-v4-flash gave no usable answer. ${UNPICK}`,
    });
    await expectNothingSaved(setup);
  });

  it('keeps an existing brief when a later generation fails (AC-46)', async () => {
    const setup = createSetup();
    const first = await setup.generate();
    setup.completeStructured.mockRejectedValueOnce(new Error('boom'));

    await catchError(setup.generate());

    expect(await setup.getState()).toEqual(first);
  });

  it('gives the model 90 seconds (AC-46)', async () => {
    vi.useFakeTimers();
    const setup = createSetup();
    setup.completeStructured.mockReturnValue(new Promise(() => {}));

    let isSettled = false;
    const running = catchError(setup.generate()).finally(() => {
      isSettled = true;
    });
    await vi.advanceTimersByTimeAsync(89_999);
    const settledBefore = isSettled;
    await vi.advanceTimersByTimeAsync(1);
    const error = await running;

    expect(settledBefore).toBe(false);
    expect(error.message).toBe(`The model openrouter/deepseek/deepseek-v4-flash took longer than 90 seconds. ${UNPICK}`);
    expect(setup.completeStructured).toHaveBeenCalledTimes(1);
    await expectNothingSaved(setup);
  });

  it.each([
    {
      name: 'a request without a response in the OpenAI SDK',
      failure: new OpenAIConnectionError({ message: 'SECRET-KEY', cause: new Error('SECRET-KEY') }),
      expected: UNREACHED,
    },
    {
      name: 'a request without a response in the Anthropic SDK',
      failure: new AnthropicConnectionError({ message: 'SECRET-KEY', cause: new Error('SECRET-KEY') }),
      expected: UNREACHED,
    },
    {
      name: 'a connection that broke before the answer',
      failure: Object.assign(new Error('SECRET-KEY'), { code: 'ERR_STREAM_PREMATURE_CLOSE' }),
      expected: UNREACHED,
    },
    {
      name: 'a network code only in the cause',
      failure: new Error('SECRET-KEY', { cause: Object.assign(new Error('SECRET-KEY'), { code: 'ENOTFOUND' }) }),
      expected: UNREACHED,
    },
    {
      name: 'a status of the provider',
      failure: Object.assign(new Error('SECRET-KEY'), { status: 429 }),
      expected: `The model openrouter/deepseek/deepseek-v4-flash failed: the provider answered with status 429. ${UNPICK}`,
    },
    {
      name: 'the time limit',
      failure: new TimeoutError(90_000),
      expected: `The model openrouter/deepseek/deepseek-v4-flash took longer than 90 seconds. ${UNPICK}`,
    },
    {
      name: 'an unknown error',
      failure: new Error('SECRET-KEY'),
      expected: `The model openrouter/deepseek/deepseek-v4-flash gave no usable answer. ${UNPICK}`,
    },
  ])('gives our own reason for $name, without the provider message (AC-46, AC-63, AC-51)', async ({ failure, expected }) => {
    const setup = createSetup();
    setup.completeStructured.mockRejectedValue(failure);

    const error = await catchError(setup.generate());

    expect(error).toMatchObject({ code: 'external_service_error', statusCode: 502, message: expected });
    expect(error.details).toBeUndefined();
    expect(error.cause).toBeUndefined();
    expect(setup.log.map((line) => line.level)).toEqual(['info', 'warn']);
    expect(JSON.stringify(setup.log)).not.toContain('SECRET-KEY');
    await expectNothingSaved(setup);
  });

  it('calls no model without a key, and names the missing key (AC-47)', async () => {
    const setup = createSetup();
    setup.getLlm.mockRejectedValue(new ConfigError('OPENROUTER_API_KEY is not configured'));

    const error = await catchError(setup.generate());

    expect(error).toMatchObject({ code: 'config_error', statusCode: 500, message: 'OPENROUTER_API_KEY is not configured' });
    expect(setup.completeStructured).not.toHaveBeenCalled();
    expect(setup.readIntent).not.toHaveBeenCalled();
    expect(setup.log.filter((line) => line.message.startsWith('brief: calling'))).toEqual([]);
    await expectNothingSaved(setup);
  });

  it('says that the brief could not be saved, and passes nothing of the failed query on (AC-51)', async () => {
    const setup = createSetup();
    setup.saveBrief.mockRejectedValue(new Error('Failed query: insert … params: SECRET-BRIEF'));
    const gate = holdModel(setup);

    const first = catchError(setup.generate());
    const second = catchError(setup.generate());
    await flushPromises();
    gate.resolve();
    const [firstError, secondError] = await Promise.all([first, second]);

    expect(firstError).toMatchObject({
      code: 'brief_not_saved',
      statusCode: 500,
      message: "The brief couldn't be saved. Try again.",
    });
    expect(firstError.details).toBeUndefined();
    expect(firstError.cause).toBeUndefined();
    expect(secondError).toBe(firstError);
    expect(setup.completeStructured).toHaveBeenCalledTimes(1);
    expect(setup.log.filter((line) => line.level === 'warn')).toHaveLength(1);
    expect(JSON.stringify(setup.log)).not.toContain('SECRET-BRIEF');
  });
});
