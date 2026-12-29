/**
 * What the log and the client get when GitHub fails the prior PRs: the real
 * OctokitGitHubClient over a faked `fetch`, behind BlastService, and the error builder
 * of the adapter. All tokens are made up.
 */
import { describe, it, expect, vi, afterEach, onTestFinished } from 'vitest';
import Fastify from 'fastify';
import { createHistoryError } from '../src/adapters/github/history-error.js';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { BlastService } from '../src/modules/blast/service.js';
import type { BlastPr } from '../src/modules/blast/types.js';
import { ExternalServiceError } from '../src/platform/errors.js';

const PR: BlastPr = {
  id: 'pr-1',
  number: 12,
  filesCount: 1,
  repoId: 'repo-1',
  repo: { owner: 'acme', name: 'app' },
  files: [{ path: 'src/a.ts', additions: 1, deletions: 0 }],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

type FetchStub = (url: string, init?: RequestInit) => Promise<Response>;

function answerWith(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

/** `fetch` as it fails without an answer, with a code on the nested cause. */
function failWithoutAnswer(code: string): FetchStub {
  return async () => {
    throw new TypeError('fetch failed', {
      cause: Object.assign(new Error(`connect ${code} 127.0.0.1:443`), { code }),
    });
  };
}

/** Loads the prior PRs, which must fail, and returns the error and every log call. */
async function failPriorPulls(respond: FetchStub, token = 'made-up-token') {
  vi.stubGlobal('fetch', respond);
  const github = new OctokitGitHubClient(token);
  const service = new BlastService({
    prStore: { findPr: async () => PR },
    indexReader: { getBlastRadius: vi.fn() },
    getGitHub: async () => github,
  });
  const logger = { error: vi.fn() };
  const failure = await service
    .getPriorPulls('ws-1', 'pr-1', logger)
    .then(() => {
      throw new Error('The request did not fail');
    })
    .catch((error: unknown) => error);

  expect(failure).toBeInstanceOf(ExternalServiceError);
  expect(logger.error).toHaveBeenCalledTimes(1);

  const details = logger.error.mock.calls[0]![0] as {
    prId: string;
    reason: string;
    cause: {
      message?: string;
      status?: number;
      code?: string;
      graphqlErrors?: { type?: string; message?: string }[];
      schemaIssues?: unknown[];
    };
  };

  return { failure: failure as ExternalServiceError, details, logged: JSON.stringify(logger.error.mock.calls) };
}

/** The line that Fastify's own logger, with its own serializers, writes for `{ err }`. */
async function logAsFastify(error: unknown): Promise<string> {
  const lines: string[] = [];
  const app = Fastify({ logger: { stream: { write: (line: string) => lines.push(line) } } });
  onTestFinished(() => app.close());

  app.log.error({ err: error }, 'the whole error');

  return lines.join('');
}

/**
 * The path of every property under a value, hidden and symbol ones too, with `*` for an
 * index. Fails for an object that isn't a plain object or an array, such as an `Error`.
 */
function listPropertyPaths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) {
    expect(typeof value).not.toBe('function');

    return [];
  }

  const isList = Array.isArray(value);
  expect(Object.getPrototypeOf(value)).toBe(isList ? Array.prototype : Object.prototype);

  const keys = Reflect.ownKeys(value).filter((key) => !(isList && key === 'length'));

  return keys.flatMap((key) => {
    const path = `${prefix}${isList ? '*' : String(key)}`;
    // Read through the descriptor, so that a getter isn't run and shows up as a failure.
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    expect(descriptor.get).toBeUndefined();

    return [path, ...listPropertyPaths(descriptor.value, `${path}.`)];
  });
}

const SUMMARY_PATHS = [
  'name',
  'message',
  'status',
  'code',
  'graphqlErrors',
  'graphqlErrors.*',
  'graphqlErrors.*.type',
  'graphqlErrors.*.message',
  'schemaIssues',
  'schemaIssues.*',
  'schemaIssues.*.path',
  'schemaIssues.*.path.*',
  'schemaIssues.*.code',
  'schemaIssues.*.message',
];

/** An answer whose one commit history is under `alias` and has the wrong form. */
function answerWithWrongShape(alias: string): Response {
  return answerWith({
    data: { repository: { id: 'repo-id', pullRequest: null, defaultBranchRef: { target: { [alias]: 'wrong' } } } },
  });
}

describe('the error that leaves the adapter', () => {
  it.each<[string, FetchStub]>([
    ['no answer', failWithoutAnswer('ECONNREFUSED')],
    ['an HTTP error', async () => answerWith({ message: 'Bad credentials' }, 401, { 'x-github-request-id': 'req-1' })],
    ['GraphQL errors', async () => answerWith({ data: null, errors: [{ type: 'NOT_FOUND', message: 'gone' }] })],
    ['an answer of the wrong form', async () => answerWithWrongShape('f0')],
  ])('carries only a plain summary of the original, after %s', async (_name, respond) => {
    const { failure } = await failPriorPulls(respond);

    expect(Object.keys(failure.cause as object).sort()).toEqual([
      'code',
      'graphqlErrors',
      'message',
      'name',
      'schemaIssues',
      'status',
    ]);
    // No raw error, stack, request, response or header, however deep or hidden.
    expect(SUMMARY_PATHS).toEqual(expect.arrayContaining(listPropertyPaths(failure.cause)));
    // Nothing besides the summary is attached to the error itself.
    expect(['message', 'stack', 'name', 'code', 'statusCode', 'details', 'cause']).toEqual(
      expect.arrayContaining(Reflect.ownKeys(failure)),
    );
    expect(failure.details).toBeUndefined();
  });

  it.each(['first-half\nsecond-half', 'Bearer first-half\nsecond-half'])(
    'can be logged whole without showing the token %j',
    async (token) => {
      // `Headers` refuses the value, and its error quotes it in the message and the stack.
      const { failure } = await failPriorPulls(async (_url, init) => {
        new Headers(init!.headers);
        throw new Error('The header was accepted');
      }, token);

      const line = await logAsFastify(failure);

      expect(line).toContain("GitHub didn't answer the request");
      expect(line).toContain('invalid header value');
      expect(line).not.toContain('first-half');
      expect(line).not.toContain('second-half');
    },
  );

  const TOKEN = 'made-up-SECRET-0123456789';
  /** The token lies across the cut at 500 characters, both before and after it is replaced. */
  const ACROSS_THE_CUT = `${'x'.repeat(495)}${TOKEN}`;
  const CUT_AFTER_REPLACING = `${'x'.repeat(495)}[REDA`;

  it('replaces the token in the message of an HTTP error before the cut', async () => {
    const { details, logged } = await failPriorPulls(async () => answerWith({ message: ACROSS_THE_CUT }, 401), TOKEN);

    expect(details.cause.message).toBe(CUT_AFTER_REPLACING);
    expect(logged).not.toContain('made-');
  });

  it('replaces the token in GraphQL error types and messages', async () => {
    const errors = [
      { type: `TYPE ${TOKEN}`, message: `${TOKEN} and again ${TOKEN}` },
      { type: 'NOT_FOUND', message: ACROSS_THE_CUT },
    ];

    const { details, logged } = await failPriorPulls(async () => answerWith({ data: null, errors }), TOKEN);

    expect(details.cause.graphqlErrors).toEqual([
      { type: 'TYPE [REDACTED]', message: '[REDACTED] and again [REDACTED]' },
      { type: 'NOT_FOUND', message: CUT_AFTER_REPLACING },
    ]);
    expect(details.cause.message).toContain('[REDACTED] and again [REDACTED]');
    expect(logged).not.toContain('made-');
  });

  it('replaces the token in a schema issue of an answer of the wrong form', async () => {
    // The names under `target` come from the answer, so an issue's path repeats them.
    const { details, logged } = await failPriorPulls(async () => answerWithWrongShape(TOKEN), TOKEN);

    expect(details.cause.schemaIssues).toMatchObject([
      { path: ['repository', 'defaultBranchRef', 'target', '[REDACTED]'] },
    ]);
    expect(logged).not.toContain('made-');
  });

  it('replaces the token in every text of a schema check, and in the name and code', () => {
    const issue = { path: ['repository', TOKEN, 0], code: `code ${TOKEN}`, message: ACROSS_THE_CUT };

    const failure = createHistoryError('our text', { name: `Error ${TOKEN}`, code: TOKEN, issues: [issue] }, TOKEN);

    expect(failure.message).toBe('our text');
    expect(failure.cause).toEqual({
      name: 'Error [REDACTED]',
      code: '[REDACTED]',
      schemaIssues: [
        { path: ['repository', '[REDACTED]', 0], code: 'code [REDACTED]', message: CUT_AFTER_REPLACING },
      ],
    });
  });

  it('cuts the message of each schema issue to 500 characters', () => {
    const issues = [1, 2].map(() => {
      return { path: ['repository'], code: 'custom', message: 'x'.repeat(900) };
    });

    const failure = createHistoryError('GitHub returned an unknown answer', { name: 'ZodError', issues });

    const summary = failure.cause as { schemaIssues: { message: string }[] };
    expect(summary.schemaIssues.map((entry) => entry.message)).toEqual(['x'.repeat(500), 'x'.repeat(500)]);
  });
});

describe('the log of failed prior PRs', () => {
  it('has the PR, our own text and the network code, and no status, when GitHub gives no answer', async () => {
    const { failure, details, logged } = await failPriorPulls(failWithoutAnswer('ECONNREFUSED'));

    expect(failure.message).toBe("GitHub didn't answer the request");
    expect(failure.details).toBeUndefined();
    expect(details.prId).toBe('pr-1');
    expect(details.reason).toBe("GitHub didn't answer the request");
    expect(details.cause.code).toBe('ECONNREFUSED');
    expect(details.cause.status).toBeUndefined();
    // No request, response, header or stack.
    expect(Object.keys(details).sort()).toEqual(['cause', 'prId', 'reason']);
    expect(Object.keys(details.cause).sort()).toEqual([
      'code',
      'graphqlErrors',
      'message',
      'name',
      'schemaIssues',
      'status',
    ]);
    for (const secret of ['made-up-token', 'authorization', '"request"', '"response"', '"headers"', '"stack"']) {
      expect(logged).not.toContain(secret);
    }
  });

  it.each<[number, string | undefined]>([
    [40, 'E'.repeat(40)],
    [41, undefined],
  ])('logs a network code of %i characters only up to 40', async (length, expected) => {
    const { details } = await failPriorPulls(failWithoutAnswer('E'.repeat(length)));

    expect(details.cause.code).toBe(expected);
  });

  it('has the status and no code after an HTTP answer, with a message of at most 500 characters', async () => {
    const { failure, details, logged } = await failPriorPulls(async () => {
      return answerWith({ message: `GITHUB-TEXT ${'x'.repeat(900)}` }, 401);
    });

    expect(failure.message).toBe("GitHub couldn't answer the request (status 401)");
    expect(details.cause.status).toBe(401);
    expect(details.cause.code).toBeUndefined();
    expect(details.cause.message).toContain('GITHUB-TEXT');
    expect(details.cause.message).toHaveLength(500);
    expect(logged).not.toContain('made-up-token');
  });

  it('cuts GraphQL errors to 5 entries of 500 characters, and keeps their text from the client', async () => {
    const errors = Array.from({ length: 7 }, (_, index) => {
      return { type: 'NOT_FOUND', message: `GITHUB-TEXT ${index} ${'x'.repeat(900)}` };
    });

    const { failure, details } = await failPriorPulls(async () => answerWith({ data: null, errors }));

    expect(failure.message).toBe('GitHub returned an error');
    expect(failure.details).toBeUndefined();
    expect(details.cause.status).toBeUndefined();
    expect(details.cause.code).toBeUndefined();
    expect(details.cause.message).toHaveLength(500);
    expect(details.cause.graphqlErrors).toHaveLength(5);
    for (const entry of details.cause.graphqlErrors!) {
      expect(entry.type).toBe('NOT_FOUND');
      expect(entry.message).toHaveLength(500);
    }
  });

  it('says that GitHub returned an error for a used up GraphQL request limit', async () => {
    const { failure, details } = await failPriorPulls(async () => {
      // A reset time in the past, so that nothing waits for it.
      return answerWith({ data: null, errors: [{ type: 'RATE_LIMITED', message: 'limit used up' }] }, 200, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': '1000000000',
      });
    });

    expect(failure.message).toBe('GitHub returned an error');
    expect(details.cause.message).toBe('GraphQL Rate Limit Exceeded');
    expect(details.cause.status).toBeUndefined();
  });

  it('logs at most 5 schema issues of an answer of another shape', async () => {
    const nodes = Array.from({ length: 8 }, () => 'not a commit');

    const { failure, details } = await failPriorPulls(async () => {
      return answerWith({
        data: { repository: { id: 'repo-id', pullRequest: null, defaultBranchRef: { target: { f0: { nodes } } } } },
      });
    });

    expect(failure.message).toBe('GitHub returned an unknown answer');
    expect(details.cause.schemaIssues).toHaveLength(5);
    expect(details.cause.message).toBeUndefined();
  });

  // `Headers` refuses a value with a line break, and its message quotes the value.
  it.each<[string, string]>([
    ['no prefix', 'first-half\nsecond-half'],
    ['`Bearer `', 'Bearer first-half\nsecond-half'],
    ['`bearer `', 'bearer first-half\nsecond-half'],
    ['`token ` with several spaces', 'token    first-half\nsecond-half'],
    ['spaces around it', '   first-half\nsecond-half   '],
    ['a prefix and spaces around it', '  Bearer first-half\nsecond-half  '],
  ])('never has a token with a line break inside, saved with %s', async (_name, token) => {
    const { failure, details, logged } = await failPriorPulls(async (_url, init) => {
      // The real check of `fetch` on the headers, without sending anything.
      new Headers(init!.headers);
      throw new Error('The header was accepted');
    }, token);

    // The message did quote the token.
    expect(details.cause.message).toContain('[REDACTED]');
    expect(details.cause.message).toContain('invalid header value');
    expect(logged).not.toContain('first-half');
    expect(logged).not.toContain('second-half');
    expect(failure.message).toBe("GitHub didn't answer the request");
  });

  it.each(['Bearer ', 'token   '])('replaces nothing for the token %j, which is only a prefix', async (token) => {
    const message = 'Bearer of bad news: the token socket closed';

    const { details } = await failPriorPulls(async () => {
      throw new TypeError('fetch failed', { cause: new Error(message) });
    }, token);

    expect(details.cause.message).toBe(message);
  });
});
