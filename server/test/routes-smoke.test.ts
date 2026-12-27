import { describe, it, expect, afterAll, onTestFinished } from 'vitest';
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
