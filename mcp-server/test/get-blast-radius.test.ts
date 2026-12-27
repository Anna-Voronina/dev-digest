import { describe, expect, it } from 'vitest';
import { startFakeApi } from './helpers/api.js';
import { connectClient } from './helpers/client.js';
import { serveDefaults } from './helpers/fixtures.js';

describe('get_blast_radius', () => {
  it('is an error that says it is not available yet, and sends no request', async () => {
    const api = await startFakeApi();
    serveDefaults(api);
    const { call } = await connectClient(api.url);

    const outcome = await call('get_blast_radius', { repo: 'acme/web', pr: 42 });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toBe("get_blast_radius isn't available yet. Continue without it.");

    // The fake API does record requests, so an empty list means something.
    await call('list_agents');
    expect(api.listCalls()).toEqual(['GET /agents']);
  });

  it('refuses an argument it does not know, by name', async () => {
    const api = await startFakeApi();
    const { call } = await connectClient(api.url);

    const outcome = await call('get_blast_radius', { repo: 'acme/web', pr: 42, depth: 2 });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('Unrecognized key: "depth"');
    expect(api.requests).toEqual([]);
  });
});
