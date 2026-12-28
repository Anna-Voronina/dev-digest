/** Answers in the shape of the real API, with the fields the server must drop. */
import type { FakeApi } from './api.js';

export const AGENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const OTHER_AGENT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const RUN_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_RUN_ID = '22222222-2222-4222-8222-222222222222';
export const THIRD_RUN_ID = '33333333-3333-4333-8333-333333333333';
export const REPO_ID = 'repo-1';
export const PULL_ID = 'pull-42';
export const START_ROUTE = `POST /pulls/${PULL_ID}/review`;
export const BLAST_ROUTE = `GET /pulls/${PULL_ID}/blast`;
export const RUN_ROUTE = `GET /runs/${RUN_ID}`;
export const ASK_FIRST_SENTENCE = 'Ask the user before starting another review.';
export const API_SECRET_TEXT = 'API-ERROR-TEXT sk-live-123';

export function buildAgent(overrides: Record<string, unknown> = {}) {
  return {
    id: AGENT_ID,
    name: 'Security Reviewer',
    description: 'Finds security problems.',
    provider: 'openai',
    model: 'gpt-4.1',
    system_prompt: 'SYSTEM-PROMPT-TEXT',
    enabled: true,
    ...overrides,
  };
}

export function buildFinding(overrides: Record<string, unknown> = {}) {
  return {
    severity: 'CRITICAL',
    category: 'security',
    title: 'Hardcoded secret',
    file: 'src/a.ts',
    start_line: 12,
    end_line: 18,
    rationale: 'A key is in the source.',
    suggestion: 'Move it to the environment.',
    dismissed_at: null,
    ...overrides,
  };
}

export function buildRun(overrides: Record<string, unknown> = {}) {
  return {
    run_id: RUN_ID,
    agent_name: 'Security Reviewer',
    status: 'done',
    review: {
      verdict: 'request_changes',
      summary: 'One secret.',
      score: 53,
      findings: [buildFinding()],
    },
    ...overrides,
  };
}

export function buildReview(overrides: Record<string, unknown> = {}) {
  return {
    id: 'review-1',
    run_id: RUN_ID,
    agent_name: 'Security Reviewer',
    kind: 'review',
    verdict: 'request_changes',
    summary: 'SUMMARY-TEXT',
    score: 53,
    created_at: '2026-12-27T10:00:00.000Z',
    is_latest_round: true,
    findings: [buildFinding()],
    ...overrides,
  };
}

export function buildBlastSymbol(overrides: Record<string, unknown> = {}) {
  return {
    symbol: 'sum',
    file: 'src/sum.ts',
    caller_count: 1,
    callers: [
      { name: 'addAll', file: 'src/service.ts', line: 3, is_test: false, endpoints: ['GET /sums'], crons: [] },
    ],
    endpoints_affected: ['GET /sums'],
    crons_affected: [],
    ...overrides,
  };
}

/** A complete map with one symbol and one caller. */
export function buildBlast(overrides: Record<string, unknown> = {}) {
  return {
    changed_symbols: [{ name: 'sum', file: 'src/sum.ts', kind: 'function' }],
    downstream: [buildBlastSymbol()],
    summary: 'SUMMARY-TEXT',
    totals: { symbols: 1, callers: 1, endpoints: 1, crons: 0 },
    degraded: false,
    reason: null,
    indexed_sha: 'abc123',
    coverage: { files_total: 2, files_saved: 2, files_not_indexed: 0 },
    ...overrides,
  };
}

/** One agent, one repo, PR #42 without reviews, and a start request whose run is done. */
export function serveDefaults(api: FakeApi): void {
  api.on('GET /agents', { json: [buildAgent()] });
  api.on('GET /repos', { json: [{ id: REPO_ID, full_name: 'acme/web' }] });
  api.on(`GET /repos/${REPO_ID}/pulls`, { json: [{ id: PULL_ID, number: 42, status: 'reviewed' }] });
  api.on(`GET /pulls/${PULL_ID}/runs/active`, { json: [] });
  api.on(`GET /pulls/${PULL_ID}/reviews`, { json: [] });
  api.on(START_ROUTE, { json: { runs: [{ run_id: RUN_ID }] } });
  api.on(RUN_ROUTE, { json: buildRun() });
  api.on(`GET /pulls/${PULL_ID}`, { json: { id: PULL_ID, body: 'PR-BODY-TEXT', files: [] } });
  api.on(BLAST_ROUTE, { json: buildBlast() });
}
