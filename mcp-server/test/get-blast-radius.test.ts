import { describe, expect, it } from 'vitest';
import { startFakeApi } from './helpers/api.js';
import { connectClient } from './helpers/client.js';
import {
  API_SECRET_TEXT,
  BLAST_ROUTE,
  buildBlast,
  buildBlastSymbol,
  PULL_ID,
  REPO_ID,
  serveDefaults,
} from './helpers/fixtures.js';

const PULL_ROUTE = `GET /pulls/${PULL_ID}`;

async function connectToDefaults() {
  const api = await startFakeApi();
  serveDefaults(api);
  const { call } = await connectClient(api.url);

  return { api, call };
}

describe('get_blast_radius', () => {
  it('loads the PR, then returns its map', async () => {
    const { api, call } = await connectToDefaults();
    api.on(BLAST_ROUTE, {
      json: buildBlast({
        downstream: [
          buildBlastSymbol({
            caller_count: 2,
            callers: [
              { name: 'addAll', file: 'src/service.ts', line: 3, is_test: false, endpoints: [], crons: [] },
              { name: 'checks', file: 'test/sum.test.ts', line: 8, is_test: true, endpoints: [], crons: [] },
            ],
            crons_affected: ['0 3 * * *'],
          }),
        ],
        totals: { symbols: 1, callers: 2, endpoints: 1, crons: 1 },
      }),
    });

    const outcome = await call('get_blast_radius', { repo: 'acme/web', pr: 42 });

    expect(api.listCalls()).toEqual(['GET /repos', `GET /repos/${REPO_ID}/pulls`, PULL_ROUTE, BLAST_ROUTE]);
    expect(outcome.answer).toStrictEqual({
      repo: 'acme/web',
      pr: 42,
      indexed_commit: 'abc123',
      totals: { symbols: 1, callers: 2, endpoints: 1, crons: 1 },
      symbols: [
        {
          symbol: 'sum',
          file: 'src/sum.ts',
          caller_count: 2,
          callers: [
            { name: 'addAll', at: 'src/service.ts:3' },
            { name: 'checks', at: 'test/sum.test.ts:8', test: true },
          ],
          endpoints: ['GET /sums'],
          crons: ['0 3 * * *'],
        },
      ],
      symbols_without_callers: [],
    });
  });

  it('names known PR numbers for an unknown PR', async () => {
    const { api, call } = await connectToDefaults();

    const outcome = await call('get_blast_radius', { repo: 'acme/web', pr: 7 });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('42');
    expect(api.countCalls(BLAST_ROUTE)).toBe(0);
  });

  it.each([
    ['loading the PR', PULL_ROUTE],
    ['reading the map', BLAST_ROUTE],
  ])("keeps the API's error text out when %s fails", async (_name, route) => {
    const { api, call } = await connectToDefaults();
    api.on(route, { status: 502, json: { error: { code: 'external_service_error', message: API_SECRET_TEXT } } });

    const outcome = await call('get_blast_radius', { repo: 'acme/web', pr: 42 });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).not.toContain('API-ERROR-TEXT');
    expect(api.countCalls(route)).toBe(1);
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
