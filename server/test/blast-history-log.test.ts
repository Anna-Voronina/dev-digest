/**
 * What the log and the client get when GitHub fails the prior PRs: the real
 * OctokitGitHubClient over a faked `fetch`, behind BlastService. All tokens are made up.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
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
  // Octokit takes the global `fetch` when the client is built, so stub it first.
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
