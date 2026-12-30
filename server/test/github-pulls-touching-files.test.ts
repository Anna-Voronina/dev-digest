/**
 * OctokitGitHubClient.findPullsTouchingFiles with a faked `fetch`: what goes to
 * GitHub, which PRs of the answer count, and how a failure is reported. Also
 * which issue a PR's description links to, because the same class reads it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { OctokitGitHubClient } from '../src/adapters/github/octokit.js';
import { ExternalServiceError } from '../src/platform/errors.js';

const REPO = { owner: 'acme', name: 'payments' };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type FetchStub = (url: string, init?: RequestInit) => Promise<Response>;

/** Octokit takes the global `fetch` when the client is built, so stub it first. */
function createClient(respond: FetchStub) {
  const fetchStub = vi.fn<FetchStub>(respond);
  vi.stubGlobal('fetch', fetchStub);

  return { client: new OctokitGitHubClient('test-token'), fetchStub };
}

function answerWith(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
}

function createPull(number: number, overrides: Record<string, unknown> = {}) {
  return {
    number,
    title: `PR ${number}`,
    mergedAt: '2026-01-02T00:00:00Z',
    author: { login: 'ann' },
    baseRepository: { id: 'repo-id' },
    ...overrides,
  };
}

function createHistory(...pulls: unknown[]) {
  return { nodes: [{ associatedPullRequests: { nodes: pulls } }] };
}

function createAnswer(histories: Record<string, unknown>, mergedAt: string | null = null) {
  return {
    data: {
      repository: { id: 'repo-id', pullRequest: { mergedAt }, defaultBranchRef: { target: histories } },
    },
  };
}

describe('findPullsTouchingFiles', () => {
  it('sends the paths as variables, never inside the query', async () => {
    const { client, fetchStub } = createClient(() => {
      return answerWith(createAnswer({ f0: createHistory(), f1: createHistory() }));
    });
    const paths = ['src/"quoted") { viewer { login } }.ts', 'src/plain.ts'];

    await client.findPullsTouchingFiles(REPO, 7, paths);

    expect(fetchStub).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(fetchStub.mock.calls[0]![1]!.body as string);
    expect(sent.variables).toEqual({ owner: 'acme', name: 'payments', number: 7, p0: paths[0], p1: paths[1] });
    for (const text of ['quoted', 'plain.ts', 'acme', 'payments']) {
      expect(sent.query).not.toContain(text);
    }
    expect(sent.query).toContain('defaultBranchRef');
  });

  it('keeps the merged PRs of this repository and merges one found under two paths', async () => {
    const { client } = createClient(() => {
      return answerWith(
        createAnswer(
          {
            f0: createHistory(
              createPull(1),
              createPull(2, { mergedAt: null }),
              createPull(3, { baseRepository: { id: 'original-of-the-fork' } }),
              createPull(4, { author: null }),
            ),
            f1: createHistory(createPull(1)),
          },
          '2026-02-01T00:00:00Z',
        ),
      );
    });

    const found = await client.findPullsTouchingFiles(REPO, 9, ['a.ts', 'b.ts']);

    expect(found).toEqual({
      currentMergedAt: '2026-02-01T00:00:00Z',
      pulls: [
        { number: 1, title: 'PR 1', author: 'ann', merged_at: '2026-01-02T00:00:00Z', paths: ['a.ts', 'b.ts'] },
        { number: 4, title: 'PR 4', author: 'unknown', merged_at: '2026-01-02T00:00:00Z', paths: ['a.ts'] },
      ],
    });
  });

  it('sends nothing without paths', async () => {
    const { client, fetchStub } = createClient(() => answerWith(createAnswer({})));

    await expect(client.findPullsTouchingFiles(REPO, 1, [])).resolves.toEqual({ currentMergedAt: null, pulls: [] });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it.each<[string, number, unknown]>([
    ['an answer of another shape', 200, { data: { repository: null } }],
    ['an answer without the history of a path', 200, createAnswer({})],
    ['a GraphQL error', 200, { data: null, errors: [{ message: 'SECRET from GitHub' }] }],
    ['a refused token', 401, { message: 'SECRET from GitHub' }],
  ])('turns %s into our own error', async (_name, status, body) => {
    const { client } = createClient(() => answerWith(body, status));

    const failure = await client.findPullsTouchingFiles(REPO, 1, ['a.ts']).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ExternalServiceError);
    expect((failure as Error).message).toMatch(/^GitHub /);
    expect(JSON.stringify([(failure as Error).message, (failure as ExternalServiceError).details])).not.toContain(
      'SECRET',
    );
  });

  it('retries a server error once', async () => {
    const { client, fetchStub } = createClient(() => answerWith({ message: 'Bad gateway' }, 502));

    await expect(client.findPullsTouchingFiles(REPO, 1, ['a.ts'])).rejects.toBeInstanceOf(ExternalServiceError);
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });

  it('gives up after 10 seconds', async () => {
    const { client, fetchStub } = createClient(() => new Promise<Response>(() => {}));
    vi.useFakeTimers();
    let failure: unknown;

    const request = client.findPullsTouchingFiles(REPO, 1, ['a.ts']).catch((error: unknown) => {
      failure = error;
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(fetchStub).toHaveBeenCalledTimes(1);
    expect(failure).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await request;

    expect(failure).toBeInstanceOf(ExternalServiceError);
  });
});

describe('the issue a PR description links to', () => {
  /** Answers the four requests of `getPullRequest`, and remembers which issue was asked for. */
  async function readLinkedIssue(body: string) {
    const issueRequests: number[] = [];
    const { client } = createClient((url) => {
      const issue = url.match(/\/issues\/(\d+)$/);

      if (issue) {
        issueRequests.push(Number(issue[1]));

        return answerWith({ number: Number(issue[1]), title: 'An issue', body: '', state: 'open' });
      }

      if (/\/pulls\/1$/.test(url)) {
        return answerWith({
          number: 1,
          title: 'PR',
          body,
          state: 'open',
          head: { ref: 'feature', sha: 'abc' },
          base: { ref: 'main' },
        });
      }

      return answerWith([]);
    });

    const pull = await client.getPullRequest(REPO, 1);

    return { number: pull.linked_issue?.number, issueRequests };
  }

  it.each([
    ['closes #12', 12],
    ['Related to #12.', 12],
    ['See #12, fixes #15', 12],
  ])('reads %j as issue %d', async (body, expected) => {
    await expect(readLinkedIssue(body)).resolves.toEqual({ number: expected, issueRequests: [expected] });
  });

  it('takes no more than linear time on a long run of spaces', async () => {
    const startedAt = performance.now();

    await readLinkedIssue(' '.repeat(200_000));

    // The pattern with `\s*` before the `#` took about a minute on this text.
    expect(performance.now() - startedAt).toBeLessThan(3_000);
  });
});
