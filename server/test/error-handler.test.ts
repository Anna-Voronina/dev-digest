import { describe, it, expect, vi, onTestFinished } from 'vitest';
import { z } from 'zod';
import { buildTestApp } from './helpers/app.js';
import { LocalNoAuthProvider } from '../src/adapters/auth/local.js';
import type { Db } from '../src/db/client.js';
import { ConfigError } from '../src/platform/errors.js';

/**
 * What the global error handler tells the client and what it writes to the log.
 * No database: the throwing routes are added by the test, and the framework
 * refusals happen before any handler runs.
 */

const GENERAL_BODY = { error: { code: 'internal_error', message: 'Internal error' } };

/** A failed query: SQL, parameter values and other internals in every field. */
function createQueryError(): Error {
  return Object.assign(
    new Error('Failed query: select * from "agents" where "id" = $1\nparams: secret-agent-id', {
      cause: new Error('invalid input syntax for type uuid: "secret-agent-id"'),
    }),
    { code: '22P02', details: { table: 'agents' } },
  );
}

/** An app that is closed after the test, with its error log captured. */
async function buildLoggedApp() {
  const app = await buildTestApp();
  const logError = vi.spyOn(app.log, 'error').mockImplementation(() => {});

  onTestFinished(async () => {
    logError.mockRestore();
    await app.close();
  });

  return { app, logError };
}

/** Call a route that throws the given value. */
async function requestThrowingRoute(thrown: unknown) {
  const { app, logError } = await buildLoggedApp();

  app.get('/throws', async () => {
    throw thrown;
  });

  const res = await app.inject({ method: 'GET', url: '/throws' });

  return { res, logError };
}

describe('error handler: unexpected errors', () => {
  it.each([
    { name: 'a failed query', thrown: createQueryError(), status: 500 },
    {
      name: 'its own 5xx status',
      thrown: Object.assign(new Error('provider said: key sk-123'), { statusCode: 503 }),
      status: 503,
    },
    {
      name: 'a status that is not an error status',
      thrown: Object.assign(new Error('moved to http://internal'), { statusCode: 302 }),
      status: 500,
    },
    { name: 'a thrown string', thrown: 'provider said: key sk-123', status: 500 },
    { name: 'a thrown null', thrown: null, status: 500 },
    { name: 'a thrown undefined', thrown: undefined, status: 500 },
  ])('answers $name with $status and only the general body', async ({ thrown, status }) => {
    const { res, logError } = await requestThrowingRoute(thrown);

    expect(res.statusCode).toBe(status);
    expect(res.json()).toEqual(GENERAL_BODY);
    expect(logError.mock.calls[0]?.[0]).toBe(thrown);
  });

  it('answers a response that fails its schema with the general body', async () => {
    const { app } = await buildLoggedApp();

    app.get('/bad-response', { schema: { response: { 200: z.object({ id: z.string() }) } } }, async () => {
      return { id: 42 as unknown as string };
    });

    const res = await app.inject({ method: 'GET', url: '/bad-response' });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual(GENERAL_BODY);
  });
});

describe('error handler: refused requests (4xx)', () => {
  it.each([
    { status: 429, code: 'rate_limited', message: 'Rate limit exceeded, retry in 1 minute' },
    { status: 418, code: 'bad_request', message: 'Short and stout' },
  ])('keeps the message of a $status and answers $code', async ({ status, code, message }) => {
    const thrown = Object.assign(new Error(message), { statusCode: status });

    const { res, logError } = await requestThrowingRoute(thrown);

    expect(res.statusCode).toBe(status);
    expect(res.json()).toEqual({ error: { code, message } });
    expect(logError.mock.calls[0]?.[0]).toBe(thrown);
  });

  it('says "Bad request" when the error has no message', async () => {
    const { res } = await requestThrowingRoute({ statusCode: 400 });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: { code: 'bad_request', message: 'Bad request' } });
  });

  it.each([
    {
      name: 'malformed JSON',
      contentType: 'application/json',
      payload: '{"provider":',
      status: 400,
      code: 'bad_request',
    },
    {
      name: 'an unsupported content type',
      contentType: 'application/xml',
      payload: '<provider>github</provider>',
      status: 415,
      code: 'unsupported_media_type',
    },
    {
      name: 'a body over 1 MB',
      contentType: 'application/json',
      payload: JSON.stringify({ provider: 'github', key: 'x'.repeat(1024 * 1024) }),
      status: 413,
      code: 'payload_too_large',
    },
  ])('answers $name with $status $code and the framework message', async ({ contentType, payload, status, code }) => {
    const { app, logError } = await buildLoggedApp();

    const res = await app.inject({
      method: 'POST',
      url: '/settings/test-connection',
      headers: { 'content-type': contentType },
      payload,
    });

    expect(res.statusCode).toBe(status);
    expect(logError).toHaveBeenCalledOnce();

    // The message must be the one of the logged, original error.
    const logged = logError.mock.calls[0]![0] as unknown as Error;
    expect(logged.message).toEqual(expect.any(String));
    expect(logged.message).not.toBe('');
    expect(res.json()).toEqual({ error: { code, message: logged.message } });
  });
});

describe('error handler: expected errors', () => {
  it('sends an AppError with its own status, code, message and details', async () => {
    const thrown = new ConfigError('OPENAI_API_KEY is not set', { provider: 'openai' });

    const { res } = await requestThrowingRoute(thrown);

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: {
        code: 'config_error',
        message: 'OPENAI_API_KEY is not set',
        details: { provider: 'openai' },
      },
    });
  });

  it.each([
    { method: 'currentUser', message: 'No system user found — run `pnpm db:seed`.' },
    { method: 'currentWorkspace', message: 'No default workspace found — run `pnpm db:seed`.' },
  ] as const)('tells the user to seed when $method finds nothing', async ({ method, message }) => {
    const emptyDb = {
      select: () => ({ from: () => ({ where: async () => [] }) }),
    } as unknown as Db;
    const auth = new LocalNoAuthProvider(emptyDb);
    const app = await buildTestApp({ overrides: { auth } });
    onTestFinished(() => app.close());

    app.get('/needs-seed', (req) => app.container.auth[method](req));

    const res = await app.inject({ method: 'GET', url: '/needs-seed' });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'config_error', message } });
  });
});
