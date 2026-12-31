import { describe, it, expect, afterAll, onTestFinished, vi } from 'vitest';
import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { validatorCompiler } from 'fastify-type-provider-zod';
import briefRoutes from '../src/modules/brief/routes.js';
import { buildTestApp } from './helpers/app.js';
import { MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';

/**
 * No-DB route smoke tests via app.inject(). `/health` and the validation/error
 * envelope don't touch the database (postgres-js connects lazily), so these run
 * without Docker. DB-backed routes are covered in integration.test.ts.
 */

describe('routes (no DB)', () => {
  it('GET /health → ok', async () => {
    const app = await buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });

  it('POST /settings/test-connection (github) returns structured ConnTestResult', async () => {
    const app = await buildTestApp({
      overrides: { github: new MockGitHubClient({ login: 'octocat' }) },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/settings/test-connection',
      payload: { provider: 'github' },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.provider).toBe('github');
    expect(body.ok).toBe(true);
    expect(body.message).toContain('octocat');
    await app.close();
  });

  it('POST /settings/test-connection (openai) uses injected LLM listModels', async () => {
    const app = await buildTestApp({
      overrides: {
        llm: { openai: new MockLLMProvider('openai', { models: [{ id: 'gpt-4.1', provider: 'openai' }] }) },
      },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/settings/test-connection',
      payload: { provider: 'openai' },
    });
    expect(res.json().ok).toBe(true);
    await app.close();
  });

  it('returns 422 structured error on invalid body', async () => {
    const app = await buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/settings/test-connection',
      payload: { provider: 'not-a-provider' },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('validation_error');
    await app.close();
  });

  it.each([
    { name: 'not a uuid', body: { agentId: 'not-a-uuid' } },
    { name: 'empty', body: { agentId: '' } },
    { name: 'not a uuid next to all: true', body: { all: true, agentId: 'not-a-uuid' } },
  ])('POST /pulls/:id/review refuses an agentId that is $name with 422', async ({ body }) => {
    const app = await buildTestApp();
    onTestFinished(async () => {
      await app.close();
    });

    const res = await app.inject({
      method: 'POST',
      url: '/pulls/00000000-0000-0000-0000-000000000000/review',
      payload: body,
    });

    // `instancePath` is the shape of the route schema's refusal, so the handler never ran.
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('validation_error');
    expect(res.json().error.details).toEqual([expect.objectContaining({ instancePath: '/agentId' })]);
  });

  it('GET /pulls/:id/smart-diff refuses an id that is not a uuid with 422', async () => {
    const app = await buildTestApp();
    onTestFinished(async () => {
      await app.close();
    });

    const res = await app.inject({ method: 'GET', url: '/pulls/abc/smart-diff' });

    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('validation_error');
  });
});

describe('PR brief routes (no DB)', () => {
  it.each(['GET', 'POST'] as const)('%s /pulls/:id/brief refuses an id that is not a uuid with 422 (AC-48)', async (method) => {
    const app = await buildTestApp();
    onTestFinished(async () => {
      await app.close();
    });

    const res = await app.inject({ method, url: '/pulls/abc/brief' });

    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('validation_error');
  });

  // The app registers no rate limiter in tests, so the routes get one here.
  it('answers 429 from the eleventh generation in a minute, but not for reading the brief (AC-49)', async () => {
    const app = Fastify();
    onTestFinished(async () => {
      await app.close();
    });
    const getContextCalls = vi.fn(async () => {
      throw new Error('no user in this test');
    });
    app.decorate('container', { auth: { currentUser: getContextCalls, currentWorkspace: getContextCalls } } as never);
    app.setValidatorCompiler(validatorCompiler);
    await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
    await app.register(briefRoutes);
    const url = '/pulls/00000000-0000-0000-0000-000000000000/brief';
    const sendTimes = async (method: 'GET' | 'POST', count: number) => {
      const codes: number[] = [];

      for (let index = 0; index < count; index += 1) {
        codes.push((await app.inject({ method, url })).statusCode);
      }

      return codes;
    };

    const posts = await sendTimes('POST', 11);
    const callsAfterPosts = getContextCalls.mock.calls.length;
    const gets = await sendTimes('GET', 11);

    expect(posts.slice(0, 10)).not.toContain(429);
    expect(posts[10]).toBe(429);
    expect(gets).not.toContain(429);
    // The refused request never reached its handler.
    expect(callsAfterPosts).toBeLessThanOrEqual(20);
    expect(callsAfterPosts).toBeGreaterThan(0);
  });
});

describe('GET /runs/:id (no DB)', () => {
  it('refuses an id that is not a uuid with 422', async () => {
    const app = await buildTestApp();
    onTestFinished(async () => {
      await app.close();
    });

    const res = await app.inject({ method: 'GET', url: '/runs/abc' });

    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('validation_error');
  });
});
