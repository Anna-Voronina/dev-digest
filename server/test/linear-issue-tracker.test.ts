/**
 * LinearIssueTracker against a stubbed `fetch`: the request it sends, what it
 * returns and that no error ever quotes the key or Linear's answer.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { LinearIssueTracker } from '../src/adapters/linear/linear-issue-tracker.js';
import { MockSecretsProvider } from '../src/adapters/mocks.js';
import { Container } from '../src/platform/container.js';
import { ExternalServiceError } from '../src/platform/errors.js';
import { createTestConfig } from './helpers/app.js';

const KEY = 'lin_api_SECRET';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubFetch(body: unknown, status = 200) {
  const fetchStub = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => {
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fetchStub);

  return fetchStub;
}

async function catchError(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }

  throw new Error('Nothing was thrown');
}

describe('LinearIssueTracker', () => {
  it('sends the key without "Bearer" and the ID only as a variable to the fixed address', async () => {
    const fetchStub = stubFetch({
      data: {
        issue: { identifier: 'ENG-12', title: 'Limit', description: null, url: null, state: { name: 'Todo' } },
      },
    });

    const ticket = await new LinearIssueTracker(KEY).getTicket('ENG-12');

    expect(ticket).toEqual({ id: 'ENG-12', title: 'Limit', description: null, state: 'Todo', url: null });
    const [url, init] = fetchStub.mock.calls[0]!;
    const sent = JSON.parse(init.body as string) as { query: string; variables: unknown };
    expect(url).toBe('https://api.linear.app/graphql');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('authorization')).toBe(KEY);
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(sent.variables).toEqual({ id: 'ENG-12' });
    expect(sent.query).not.toContain('ENG-12');
  });

  it('returns null for a ticket Linear answers as null, and the key owner as the user name', async () => {
    stubFetch({ data: { issue: null } });
    expect(await new LinearIssueTracker(KEY).getTicket('ENG-12')).toBeNull();

    stubFetch({ data: { viewer: { name: 'Ada' } } });
    expect(await new LinearIssueTracker(KEY).currentUserName()).toBe('Ada');
  });

  it.each(['eng-12', 'ENG-0', 'ENG-12"){x}', '../ENG-12', ''])('sends nothing for the ID %j', async (id) => {
    const fetchStub = stubFetch({ data: { issue: null } });

    expect(await new LinearIssueTracker(KEY).getTicket(id)).toBeNull();
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it.each<[string, unknown, number, string]>([
    ['a 401', `bad key ${KEY} BODY-TEXT`, 401, '401'],
    ['a 429', 'BODY-TEXT', 429, '429'],
    ['errors with status 200', { data: null, errors: [{ message: `BODY-TEXT ${KEY}` }] }, 200, '200'],
    ['an answer that is not JSON', 'BODY-TEXT', 200, '200'],
    ['an unknown answer', { data: { other: 'BODY-TEXT' } }, 200, '200'],
  ])('throws our own error on %s', async (_name, body, status, shownStatus) => {
    stubFetch(body, status);

    const error = await catchError(() => {
      return new LinearIssueTracker(KEY).getTicket('ENG-12');
    });

    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.message).toContain(shownStatus);
    expect(error.message).not.toMatch(/SECRET|BODY-TEXT/);
    expect((error as ExternalServiceError).details).toBeUndefined();
  });

  it.each([
    ['a timeout', new DOMException('The operation timed out', 'TimeoutError')],
    ['a fetch error that quotes the key', new TypeError(`Invalid header value: ${KEY}`)],
  ])('throws our own error on %s', async (_name, failure) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(failure));

    const error = await catchError(() => {
      return new LinearIssueTracker(KEY).currentUserName();
    });

    expect(error).toBeInstanceOf(ExternalServiceError);
    expect(error.message).not.toContain('SECRET');
    expect(error.cause).toBeUndefined();
  });

  it('gives each request 10 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    stubFetch({ data: { issue: null } });

    await new LinearIssueTracker(KEY).getTicket('ENG-12');

    expect(timeout).toHaveBeenCalledWith(10_000);
  });
});

describe('Container.issueTracker', () => {
  it('is null without a key and calls nothing; with a key it is a tracker', async () => {
    const fetchStub = stubFetch({ data: { viewer: { name: 'Ada' } } });
    const createContainer = (secrets: MockSecretsProvider) => {
      return new Container(createTestConfig(), {} as never, { secrets });
    };

    expect(await createContainer(new MockSecretsProvider()).issueTracker()).toBeNull();
    expect(fetchStub).not.toHaveBeenCalled();

    const tracker = await createContainer(new MockSecretsProvider({ LINEAR_API_KEY: KEY })).issueTracker();

    expect(await tracker?.currentUserName()).toBe('Ada');
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });
});
