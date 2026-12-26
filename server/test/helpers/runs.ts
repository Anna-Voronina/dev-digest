import * as t from '../../src/db/schema.js';
import type { RunTrace } from '@devdigest/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { vi } from 'vitest';
import type { PgFixture } from './pg.js';

/**
 * `runReview` is fire-and-forget: the POST returns runIds immediately and each
 * agent's review is persisted in the background (the client subscribes to SSE).
 * Tests that assert on persisted reviews/findings must first wait for the
 * background runs to finish. This polls `agent_runs` until every row for the PR
 * reaches a terminal status (done / failed / cancelled). For the trace, use
 * `waitForRunTrace`.
 */
const TERMINAL = new Set(['done', 'failed', 'cancelled']);

export async function waitForPrRuns(
  db: PgFixture['handle']['db'],
  prId: string,
  opts: { expected?: number; timeoutMs?: number } = {},
): Promise<Array<typeof t.agentRuns.$inferSelect>> {
  const { expected, timeoutMs = 10_000 } = opts;
  const start = Date.now();
  for (;;) {
    const runs = await db.select().from(t.agentRuns).where(eq(t.agentRuns.prId, prId));
    const terminal = runs.filter((r) => TERMINAL.has(r.status ?? ''));
    // With an explicit `expected`, wait until that many runs finish (ignores any
    // extra rows, e.g. a trifecta scan). Otherwise wait for all rows to settle.
    const done =
      expected != null
        ? terminal.length >= expected
        : runs.length > 0 && terminal.length === runs.length;
    if (done) return runs;
    if (Date.now() - start > timeoutMs) return runs;
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Read a run's trace once it is saved. A run gets its final status just before
 * its trace is written, so `waitForPrRuns` alone can be too early for the trace.
 */
export async function waitForRunTrace(app: FastifyInstance, runId: string): Promise<RunTrace> {
  return vi.waitFor(
    async () => {
      const res = await app.inject({ method: 'GET', url: `/runs/${runId}/trace` });

      if (res.statusCode !== 200) {
        throw new Error(`The trace of run ${runId} is not available: ${res.statusCode} ${res.body}`);
      }

      return res.json<RunTrace>();
    },
    { timeout: 10_000, interval: 25 },
  );
}
