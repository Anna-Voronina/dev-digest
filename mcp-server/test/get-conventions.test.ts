import { describe, expect, it } from 'vitest';
import { startFakeApi } from './helpers/api.js';
import { connectClient } from './helpers/client.js';
import { REPO_ID } from './helpers/fixtures.js';

const SCANNED = { scanned_at: '2026-12-01T00:00:00.000Z' };

function buildConvention(overrides: Record<string, unknown> = {}) {
  return {
    id: 'convention-1',
    rule: 'Use named exports',
    category: 'style',
    evidence_path: 'src/a.ts',
    evidence_start_line: 3,
    evidence_end_line: 9,
    evidence_snippet: 'SNIPPET-TEXT',
    status: 'accepted',
    ...overrides,
  };
}

async function readConventions(candidates: unknown[], lastScan: unknown = SCANNED, repo = 'acme/web') {
  const api = await startFakeApi();
  api.on('GET /repos', { json: [{ id: REPO_ID, full_name: 'acme/web' }] });
  api.on(`GET /repos/${REPO_ID}/conventions`, { json: { candidates, last_scan: lastScan } });
  const { call } = await connectClient(api.url);

  return { api, outcome: await call('get_conventions', { repo }) };
}

describe('get_conventions', () => {
  it('returns only accepted conventions without snippets, counts the pending ones and starts no scan', async () => {
    const { api, outcome } = await readConventions(
      [
        buildConvention(),
        buildConvention({ rule: 'One line', evidence_start_line: 5, evidence_end_line: 5 }),
        buildConvention({ rule: 'PENDING-RULE', status: 'pending' }),
        buildConvention({ rule: 'PENDING-RULE-2', status: 'pending' }),
        buildConvention({ rule: 'REJECTED-RULE', status: 'rejected' }),
      ],
      SCANNED,
      'ACME/Web',
    );

    expect(outcome.answer).toEqual({
      repo: 'acme/web',
      conventions: [
        { rule: 'Use named exports', category: 'style', file: 'src/a.ts', lines: '3-9' },
        { rule: 'One line', category: 'style', file: 'src/a.ts', lines: '5' },
      ],
      pending: 2,
    });
    expect(outcome.text).toBe(JSON.stringify(outcome.answer));
    expect(outcome.text).not.toContain('SNIPPET-TEXT');
    expect(api.listCalls()).toEqual(['GET /repos', `GET /repos/${REPO_ID}/conventions`]);
  });

  it('returns at most 50 and notes how many there are', async () => {
    const candidates = Array.from({ length: 51 }, (_, index) => {
      return buildConvention({ rule: `Rule ${index}` });
    });

    const { outcome } = await readConventions(candidates);

    expect(outcome.answer.conventions).toHaveLength(50);
    expect(outcome.answer.note).toContain('50');
    expect(outcome.answer.note).toContain('51');
  });

  it('says to scan a repository that was never scanned', async () => {
    const { outcome } = await readConventions([], null);

    expect(outcome.answer.conventions).toEqual([]);
    expect(outcome.answer.note).toMatch(/never scanned/i);
    expect(outcome.answer.note).toMatch(/Conventions page in DevDigest/);
  });

  it('names the pending count when nothing is accepted', async () => {
    const { outcome } = await readConventions([
      buildConvention({ status: 'pending' }),
      buildConvention({ status: 'pending' }),
      buildConvention({ status: 'rejected' }),
    ]);

    expect(outcome.answer.conventions).toEqual([]);
    expect(outcome.answer.pending).toBe(2);
    expect(outcome.answer.note).toMatch(/accepted/i);
    expect(outcome.answer.note).toContain('2');
    expect(outcome.answer.note).toContain('DevDigest');
    expect(outcome.answer.note).toMatch(/decide on them/i);
    expect(outcome.answer.note).not.toMatch(/was rejected/);
  });

  it('says that every convention was rejected when none is accepted or pending', async () => {
    const { outcome } = await readConventions([
      buildConvention({ status: 'rejected' }),
      buildConvention({ rule: 'Other rule', status: 'rejected' }),
    ]);

    expect(outcome.answer).toEqual({
      repo: 'acme/web',
      conventions: [],
      pending: 0,
      note: 'Every convention found in this repository was rejected.',
    });
  });

  it('says that a scan found nothing', async () => {
    const { outcome } = await readConventions([]);

    expect(outcome.answer.conventions).toEqual([]);
    expect(outcome.answer.note).toMatch(/found no/i);
  });

  it('names 10 imported repositories and the number of others for an unknown one', async () => {
    const api = await startFakeApi();
    const repos = Array.from({ length: 12 }, (_, index) => {
      return { id: `repo-${index}`, full_name: `acme/repo-${String(index).padStart(2, '0')}` };
    });
    api.on('GET /repos', { json: repos });
    const { call } = await connectClient(api.url);

    const outcome = await call('get_conventions', { repo: 'acme/missing' });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('acme/repo-00');
    expect(outcome.text).toContain('acme/repo-09');
    expect(outcome.text).not.toContain('acme/repo-10');
    expect(outcome.text).toContain('and 2 more');
    expect(outcome.text).toContain('add it in DevDigest');
    expect(api.listCalls()).toEqual(['GET /repos']);
  });

  it('refuses an argument it does not know, by name', async () => {
    const api = await startFakeApi();
    const { call } = await connectClient(api.url);

    const outcome = await call('get_conventions', { repo: 'acme/web', status: 'pending' });

    expect(outcome.isError).toBe(true);
    expect(outcome.text).toContain('Unrecognized key: "status"');
    expect(api.requests).toEqual([]);
  });
});
