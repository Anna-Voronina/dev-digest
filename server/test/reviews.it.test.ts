import { describe, it, expect, beforeAll, afterAll, onTestFinished, vi } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { waitForPrRuns, waitForRunTrace } from './helpers/runs.js';
import { buildTestApp, DEFAULT_PR_INTENT } from './helpers/app.js';
import { seed } from '../src/db/seed.js';
import {
  MockLLMProvider,
  MockEmbedder,
  MockGitClient,
  MockGitHubClient,
} from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import { eq } from 'drizzle-orm';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SmartDiffResponse, type Review } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const describeIfDocker = hasDocker ? describe : describe.skip;

/**
 * A unified diff touching src/config.ts (line 11 added) so grounding can keep a
 * finding on line 11 and drop one on line 999 / a non-existent file.
 */
const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

/** A Review fixture: one valid finding (line 11), one hallucinated (line 999). */
const REVIEW_FIXTURE: Review = {
  verdict: 'request_changes',
  summary: 'Hardcoded Stripe secret introduced.',
  score: 42,
  findings: [
    {
      id: 'f-valid',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      rationale: 'A live Stripe key is committed in source.',
      suggestion: 'Move the key to an environment variable.',
      confidence: 0.95,
      kind: 'finding',
    },
    {
      id: 'f-halluc',
      severity: 'WARNING',
      category: 'bug',
      title: 'Phantom finding on a line not in the diff',
      file: 'src/config.ts',
      start_line: 999,
      end_line: 999,
      rationale: 'This line does not exist in the diff.',
      confidence: 0.5,
      kind: 'finding',
    },
  ],
};

let repoSeq = 0;
async function setupRepoAndPr(db: PgFixture['handle']['db'], workspaceId: string) {
  const name = `payments-api-${repoSeq++}`;
  const [repo] = await db
    .insert(t.repos)
    .values({ workspaceId, owner: 'acme', name, fullName: `acme/${name}` })
    .returning();
  const [pr] = await db
    .insert(t.pullRequests)
    .values({
      workspaceId,
      repoId: repo!.id,
      number: 482,
      title: 'Add rate limiting',
      author: 'marisa.koch',
      branch: 'feat/rl',
      base: 'main',
      headSha: 'a1b2c3d4',
      additions: 1,
      deletions: 0,
      filesCount: 1,
      status: 'needs_review',
      body: 'Add rate limiting. Closes #471.',
    })
    .returning();
  // persist the patch so the reviewer can reconstruct a diff (MockGit also returns one)
  await db.insert(t.prFiles).values({
    prId: pr!.id,
    path: 'src/config.ts',
    additions: 1,
    deletions: 0,
    patch: '@@ -10,3 +10,4 @@\n   port: 3000,\n+  stripeKey: "sk_live_xxx",\n   redisUrl: x,',
  });
  return { repo: repo!, pr: pr! };
}

describeIfDocker('A2 reviews + agents (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function appWith(structured: unknown, provider: 'openai' | 'anthropic' = 'openai') {
    return buildTestApp({
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        llm: {
          [provider]: new MockLLMProvider(provider, { structured }),
        },
      },
    });
  }

  it('agents CRUD', async () => {
    const app = await appWith(REVIEW_FIXTURE);

    const created = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: {
        name: 'Test Reviewer',
        provider: 'openai',
        model: 'gpt-4.1',
        system_prompt: 'You are a reviewer.',
      },
    });
    expect(created.statusCode).toBe(201);
    const agent = created.json();
    expect(agent.version).toBe(1);

    const list = (await app.inject({ method: 'GET', url: '/agents' })).json();
    expect(list.some((listedAgent: { id: string }) => listedAgent.id === agent.id)).toBe(true);

    // a config change bumps version
    const updated = (
      await app.inject({
        method: 'PUT',
        url: `/agents/${agent.id}`,
        payload: { system_prompt: 'Updated prompt.' },
      })
    ).json();
    expect(updated.version).toBe(2);

    await app.close();
  });

  it('runs a review: map-reduce + grounding drops the hallucinated finding, keeps the valid one', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);

    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'Sec', provider: 'openai', model: 'gpt-4.1', system_prompt: 'sec' },
      })
    ).json();

    const res = await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/review`,
      payload: { agentId: agent.id },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.runs).toHaveLength(1);

    // runReview is fire-and-forget: wait for the background run, then read the
    // persisted reviews (the POST returns runIds, not the reviews themselves).
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const reviews = (
      await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })
    ).json();
    expect(reviews).toHaveLength(1);

    const review = reviews[0];
    expect(review.verdict).toBe('request_changes');
    // Score is derived from the GROUNDED findings, not the model's self-reported
    // 42: grounding keeps one CRITICAL (line 11) ⇒ 100 − 35 = 65.
    expect(review.score).toBe(65);
    // grounding kept only the valid finding (line 11), dropped the line-999 one
    expect(review.findings).toHaveLength(1);
    expect(review.findings[0].file).toBe('src/config.ts');
    expect(review.findings[0].start_line).toBe(11);

    // a run_traces document was written (single doc)
    const runId = body.runs[0].run_id;
    const trace = await waitForRunTrace(app, runId);
    expect(trace.config.model).toBe('gpt-4.1');
    expect(trace.stats.grounding).toBe('1/2 passed');
    expect(trace.log.length).toBeGreaterThan(0);

    // agent_runs row populated for A5 to aggregate
    const [run] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, runId));
    expect(run!.status).toBe('done');
    expect(run!.findingsCount).toBe(1);
    expect(run!.grounding).toBe('1/2 passed');

    // cost tracking: the run's costUsd (mock LLM reports $0.001/call) lands on
    // agent_runs, the trace stats, the run history and the PR-list rollup.
    expect(run!.costUsd).toBeGreaterThan(0);
    expect(trace.stats.cost_usd).toBe(run!.costUsd);
    const history = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/runs` })).json();
    expect(history[0].cost_usd).toBe(run!.costUsd);
    const list = (await app.inject({ method: 'GET', url: `/repos/${pr.repoId}/pulls` })).json();
    expect(list.find((listedPr: { id: string }) => listedPr.id === pr.id).cost_usd).toBe(run!.costUsd);

    await app.close();
  });

  it('PR-list cost totals every done run, re-runs included; failed/cancelled/running excluded', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);

    const createAgent = async (name: string) => {
      const payload = { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 'rev' };
      return (await app.inject({ method: 'POST', url: '/agents', payload })).json();
    };
    const firstAgent = await createAgent('Cost Agent A');
    const secondAgent = await createAgent('Cost Agent B');

    // The excluded rows carry a cost on purpose: without the route's
    // status='done' filter they would be added to the total.
    await pg.handle.db.insert(t.agentRuns).values([
      { workspaceId, prId: pr.id, agentId: firstAgent.id, status: 'done', costUsd: 0.5 },
      { workspaceId, prId: pr.id, agentId: firstAgent.id, status: 'done', costUsd: 0.002 }, // re-run
      { workspaceId, prId: pr.id, agentId: secondAgent.id, status: 'done', costUsd: 0.03 },
      { workspaceId, prId: pr.id, agentId: firstAgent.id, status: 'failed', costUsd: 9 },
      { workspaceId, prId: pr.id, agentId: firstAgent.id, status: 'cancelled', costUsd: 8 },
      { workspaceId, prId: pr.id, agentId: secondAgent.id, status: 'running', costUsd: 7 },
    ]);

    const list = (await app.inject({ method: 'GET', url: `/repos/${pr.repoId}/pulls` })).json();
    const listed = list.find((listedPr: { id: string }) => listedPr.id === pr.id);
    expect(listed.cost_usd).toBeCloseTo(0.532, 10);

    await app.close();
  });

  it.each([
    { name: 'skips done runs with an unknown cost', costs: [null, 0.01], expected: 0.01 },
    { name: 'is null when every done run has an unknown cost', costs: [null, null], expected: null },
    { name: 'keeps a genuine zero (free model)', costs: [0], expected: 0 },
  ])('PR-list cost $name', async ({ costs, expected }) => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);

    await pg.handle.db
      .insert(t.agentRuns)
      .values(costs.map((costUsd) => ({ workspaceId, prId: pr.id, status: 'done', costUsd })));

    const list = (await app.inject({ method: 'GET', url: `/repos/${pr.repoId}/pulls` })).json();
    const listed = list.find((listedPr: { id: string }) => listedPr.id === pr.id);
    expect(listed.cost_usd).toBe(expected);

    await app.close();
  });

  it('PR-list findings: latest review round only (newest review per agent); null when never reviewed', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);

    const getTimestamp = (minute: number) => new Date(Date.UTC(2026, 11, 14, 12, minute));
    const createFinding = (reviewId: string, severity: string, title: string) => ({
      reviewId,
      severity,
      title,
      category: 'bug',
      file: 'src/a.ts',
      startLine: 1,
      endLine: 2,
      rationale: 'why',
      confidence: 0.9,
    });

    const before = (await app.inject({ method: 'GET', url: `/repos/${pr.repoId}/pulls` })).json();
    expect(before.find((listedPr: { id: string }) => listedPr.id === pr.id).findings).toBeNull();

    // Agent ids are not FKs on reviews, so plain uuids stand in for two agents.
    const secAgent = '00000000-0000-4000-8000-000000000001';
    const perfAgent = '00000000-0000-4000-8000-000000000002';
    const [oldSec, newSec, perf] = await pg.handle.db
      .insert(t.reviews)
      .values([
        { workspaceId, prId: pr.id, agentId: secAgent, kind: 'review', createdAt: getTimestamp(0) },
        { workspaceId, prId: pr.id, agentId: secAgent, kind: 'review', createdAt: getTimestamp(2) },
        { workspaceId, prId: pr.id, agentId: perfAgent, kind: 'review', createdAt: getTimestamp(1) },
      ])
      .returning();
    await pg.handle.db.insert(t.findings).values([
      createFinding(oldSec!.id, 'CRITICAL', 'stale sec finding'),
      createFinding(newSec!.id, 'WARNING', 'latest sec finding'),
      createFinding(perf!.id, 'SUGGESTION', 'perf finding'),
    ]);

    const list = (await app.inject({ method: 'GET', url: `/repos/${pr.repoId}/pulls` })).json();
    const listed = list.find((listedPr: { id: string }) => listedPr.id === pr.id);

    const titles = listed.findings.map((listedFinding: { title: string }) => listedFinding.title).sort();
    expect(titles).toEqual(['latest sec finding', 'perf finding']);

    const perfFinding = listed.findings.find((listedFinding: { title: string }) => listedFinding.title === 'perf finding');
    expect(perfFinding).toMatchObject({
      severity: 'SUGGESTION',
      category: 'bug',
      file: 'src/a.ts',
      start_line: 1,
      end_line: 2,
      rationale: 'why',
      confidence: 0.9,
    });

    await app.close();
  });

  it('PR-list cost is null (not 0) when the PR has no done run', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    await pg.handle.db
      .insert(t.agentRuns)
      .values({ workspaceId, prId: pr.id, status: 'failed', costUsd: null });
    const list = (await app.inject({ method: 'GET', url: `/repos/${pr.repoId}/pulls` })).json();
    expect(list.find((listedPr: { id: string }) => listedPr.id === pr.id).cost_usd).toBeNull();
    await app.close();
  });

  it.each([
    { name: 'no body', request: {} },
    {
      name: 'a JSON null body',
      request: { headers: { 'content-type': 'application/json' }, payload: 'null' },
    },
    { name: 'an empty object', request: { payload: {} } },
  ])('a review request with $name is 400 invalid_run_request', async ({ request }) => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);

    const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, ...request });

    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('invalid_run_request');
  });

  it('a review request with the uuid of an unknown agent is 404 not_found', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);

    const res = await app.inject({
      method: 'POST',
      url: `/pulls/${pr.id}/review`,
      payload: { agentId: '00000000-0000-0000-0000-000000000000' },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it('dual-provider structured output: anthropic provider returns the same Review shape', async () => {
    const app = await appWith(REVIEW_FIXTURE, 'anthropic');
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'Claude Rev', provider: 'anthropic', model: 'claude-x', system_prompt: 'rev' },
      })
    ).json();
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const reviews = (
      await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })
    ).json();
    expect(reviews[0].findings).toHaveLength(1);
    expect(reviews[0].model).toBe('claude-x');
    await app.close();
  });

  it('finding actions: accept, dismiss', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'ActAgent', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
    await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const reviews = (
      await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })
    ).json();
    const findingId = reviews[0].findings[0].id;

    const accepted = (
      await app.inject({ method: 'POST', url: `/findings/${findingId}/accept` })
    ).json();
    expect(accepted.finding.accepted_at).not.toBeNull();

    const dismissed = (
      await app.inject({ method: 'POST', url: `/findings/${findingId}/dismiss` })
    ).json();
    expect(dismissed.finding.dismissed_at).not.toBeNull();
    expect(dismissed.finding.accepted_at).toBeNull();

    await app.close();
  });

  it('SSE: /runs/:id/events streams events and completes', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'SseAgent', provider: 'openai', model: 'gpt-4.1', system_prompt: 's' },
      })
    ).json();
    // The run is synchronous; events are buffered on the bus. Subscribing after
    // the run still replays the buffer (replay-first semantics), then completes.
    const body = (
      await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } })
    ).json();
    const runId = body.runs[0].run_id;

    const sse = await app.inject({ method: 'GET', url: `/runs/${runId}/events` });
    expect(sse.statusCode).toBe(200);
    expect(sse.headers['content-type']).toContain('text/event-stream');
    // The replay buffer should contain our log lines as SSE `data:` frames.
    expect(sse.payload).toContain('Starting review');
    expect(sse.payload).toContain('Citation grounding');
    await app.close();
  });

  it('run all enabled agents reviews with each enabled agent', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const body = (
      await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { all: true } })
    ).json();
    // seed has 2 enabled agents; we may have created more above in this PR's ws.
    expect(body.runs.length).toBeGreaterThanOrEqual(2);
    await app.close();
  });

  // ---- intent and scope filter ---------------------------------------------

  const SCOPED_FINDINGS = [
    { title: 'Minor outside', severity: 'WARNING', category: 'perf', scope: 'out_of_scope' },
    { title: 'Bug outside', severity: 'WARNING', category: 'bug', scope: 'out_of_scope' },
    { title: 'Critical outside', severity: 'CRITICAL', category: 'bug', scope: 'out_of_scope' },
    { title: 'Security outside', severity: 'WARNING', category: 'security', scope: 'out_of_scope' },
    { title: 'Inside', severity: 'WARNING', category: 'bug', scope: 'in_scope' },
    { title: 'No label', severity: 'WARNING', category: 'bug' },
  ];
  const SCOPED_REVIEW = {
    verdict: 'request_changes',
    summary: 'Several problems.',
    score: 1,
    findings: SCOPED_FINDINGS.map((finding) => {
      return {
        ...finding,
        id: finding.title,
        file: 'src/config.ts',
        start_line: 11,
        end_line: 11,
        rationale: 'why',
        confidence: 0.9,
      };
    }),
  };

  /** An app whose agents and intent both use the `openrouter` mock. */
  async function setupIntentApp(
    answers: Record<string, unknown>,
    github?: MockGitHubClient,
  ) {
    const openrouter = new MockLLMProvider('openai', { structuredBySchema: answers });
    const app = await buildTestApp({
      db: pg.handle.db,
      overrides: {
        embedder: new MockEmbedder(),
        git: new MockGitClient({ diff: DIFF }),
        llm: { openrouter },
        ...(github ? { github } : {}),
      },
    });
    onTestFinished(async () => {
      await app.close();
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const createAgent = async (name: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/agents',
        payload: {
          name,
          provider: 'openrouter',
          model: 'deepseek/deepseek-v4-flash',
          system_prompt: 'review',
          ci_fail_on: 'warning',
        },
      });
      expect(res.statusCode).toBe(201);

      return res.json<{ id: string }>().id;
    };
    const countCalls = (schemaName: string) => {
      return openrouter.calls.filter((call) => {
        return (call.req as { schemaName?: string } | null)?.schemaName === schemaName;
      }).length;
    };
    const startReview = async (payload: object) => {
      const res = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload });
      expect(res.statusCode).toBe(200);

      return res.json<{ runs: { run_id: string }[] }>().runs;
    };

    return { app, pr, openrouter, createAgent, countCalls, startReview };
  }

  async function readLog(app: Awaited<ReturnType<typeof buildTestApp>>, runId: string) {
    const trace = await waitForRunTrace(app, runId);
    const lines = trace.log.map((line) => {
      return line.msg;
    });

    return { trace, lines };
  }

  it('puts the intent in the prompt and the trace, hides the minor out-of-scope finding and returns the labels', async () => {
    const setup = await setupIntentApp({ PrIntent: DEFAULT_PR_INTENT, Review: SCOPED_REVIEW });
    const agentId = await setup.createAgent('Intent reviewer');

    const [run] = await setup.startReview({ agentId });
    await waitForPrRuns(pg.handle.db, setup.pr.id, { expected: 1 });
    const { trace, lines } = await readLog(setup.app, run!.run_id);
    const [review] = (
      await setup.app.inject({ method: 'GET', url: `/pulls/${setup.pr.id}/reviews` })
    ).json();

    const labels = review.findings.map((finding: { title: string; scope: string | null }) => {
      return [finding.title, finding.scope];
    });
    expect(labels).toHaveLength(5);
    expect(labels).toEqual(
      expect.arrayContaining([
        ['Critical outside', 'out_of_scope'],
        ['Security outside', 'out_of_scope'],
        ['Bug outside', 'out_of_scope'],
        ['Inside', 'in_scope'],
        ['No label', null],
      ]),
    );
    // 100 - 35 - 4 x 12: the hidden warning counts nowhere.
    expect(review.score).toBe(17);
    expect(review.verdict).toBe('request_changes');
    const [runRow] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, run!.run_id));
    expect(runRow).toMatchObject({ status: 'done', findingsCount: 5, blockers: 5, score: 17 });

    const reviewCall = setup.openrouter.calls.find((call) => {
      return (call.req as { schemaName: string }).schemaName === 'Review';
    });
    const userPrompt = (reviewCall!.req as { messages: { content: string }[] }).messages[1]!.content;
    expect(userPrompt).toContain('<untrusted source="pr-intent">');
    expect(userPrompt).toContain(DEFAULT_PR_INTENT.summary);
    expect(trace.prompt_assembly.intent).toContain(DEFAULT_PR_INTENT.summary);
    expect(lines).toContain('scope filter hid "Minor outside" in src/config.ts');
    expect(lines.some((line) => line.startsWith('Intent call → openrouter/'))).toBe(true);
    expect(lines.some((line) => line.startsWith('Review call → '))).toBe(true);
  });

  it('prepares the intent once for two agents and shows it in each log', async () => {
    const setup = await setupIntentApp({ PrIntent: DEFAULT_PR_INTENT, Review: REVIEW_FIXTURE });
    await setup.createAgent('Twin A');
    await setup.createAgent('Twin B');

    const runs = await setup.startReview({ all: true });
    const openrouterRuns = await waitForPrRuns(pg.handle.db, setup.pr.id, { expected: runs.length });

    expect(runs.length).toBeGreaterThanOrEqual(2);
    expect(openrouterRuns).toHaveLength(runs.length);
    expect(setup.countCalls('PrIntent')).toBe(1);

    for (const run of runs) {
      const { lines } = await readLog(setup.app, run.run_id);
      expect(lines.some((line) => line.startsWith('Intent call → '))).toBe(true);
    }
  });

  it('runs without intent and filter when the intent call fails, and still ends as done', async () => {
    // No `PrIntent` answer, so the mock refuses the intent call.
    const setup = await setupIntentApp({ Review: SCOPED_REVIEW });
    const agentId = await setup.createAgent('No intent reviewer');

    const [run] = await setup.startReview({ agentId });
    const [finished] = await waitForPrRuns(pg.handle.db, setup.pr.id, { expected: 1 });
    const { trace, lines } = await readLog(setup.app, run!.run_id);
    const [review] = (
      await setup.app.inject({ method: 'GET', url: `/pulls/${setup.pr.id}/reviews` })
    ).json();

    expect(finished!.status).toBe('done');
    expect(review.findings).toHaveLength(SCOPED_FINDINGS.length);
    expect(review.findings.filter((finding: { scope: unknown }) => finding.scope !== null)).toEqual([]);
    expect(trace.prompt_assembly.intent).toBeNull();
    expect(lines.some((line) => line.startsWith('Review runs without intent: '))).toBe(true);
    expect(lines).toContain('Scope filter off: no intent');
  });

  it('reads as generating as soon as the review request has answered', async () => {
    const setup = await setupIntentApp({ PrIntent: DEFAULT_PR_INTENT, Review: REVIEW_FIXTURE });
    const agentId = await setup.createAgent('Slow intent reviewer');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answer = setup.openrouter.completeStructured.bind(setup.openrouter);
    vi.spyOn(setup.openrouter, 'completeStructured').mockImplementation(async (request) => {
      await gate;

      return answer(request);
    });
    onTestFinished(() => {
      release();
    });

    await setup.startReview({ agentId });
    const during = (
      await setup.app.inject({ method: 'GET', url: `/pulls/${setup.pr.id}/intent` })
    ).json();
    release();
    await waitForPrRuns(pg.handle.db, setup.pr.id, { expected: 1 });

    expect(during).toMatchObject({ intent: null, is_generating: true });
  });

  it('reviews the commit the refresh brought in', async () => {
    const github = new MockGitHubClient({ detail: { head_sha: 'newcommit', files_count: 1 } });
    const setup = await setupIntentApp(
      { PrIntent: DEFAULT_PR_INTENT, Review: REVIEW_FIXTURE },
      github,
    );
    const agentId = await setup.createAgent('Refreshing reviewer');

    await setup.startReview({ agentId });
    await waitForPrRuns(pg.handle.db, setup.pr.id, { expected: 1 });

    const [row] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.id, setup.pr.id));
    expect(row!.headSha).toBe('newcommit');
    expect(row!.lastReviewedSha).toBe('newcommit');
  });

  /** Saves reviews of two agents, one of them re-run, and a newer summary; one finding each. */
  async function setupReviewRounds() {
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const getTimestamp = (minute: number) => {
      return new Date(Date.UTC(2026, 11, 14, 12, minute));
    };

    // Agent ids are not FKs on reviews, so plain uuids stand in for two agents.
    const secAgent = '00000000-0000-4000-8000-000000000001';
    const perfAgent = '00000000-0000-4000-8000-000000000002';
    const base = { workspaceId, prId: pr.id };
    const [oldSec, newSec, perf, summary] = await pg.handle.db
      .insert(t.reviews)
      .values([
        { ...base, agentId: secAgent, kind: 'review', createdAt: getTimestamp(0) },
        { ...base, agentId: secAgent, kind: 'review', createdAt: getTimestamp(2) },
        { ...base, agentId: perfAgent, kind: 'review', createdAt: getTimestamp(1) },
        { ...base, agentId: secAgent, kind: 'summary', createdAt: getTimestamp(3) },
      ])
      .returning();

    const createFinding = (reviewId: string, startLine: number) => {
      return {
        reviewId,
        severity: 'WARNING',
        category: 'bug',
        title: `finding on line ${startLine}`,
        file: 'src/config.ts',
        startLine,
        endLine: startLine,
        rationale: 'why',
        confidence: 0.9,
      };
    };
    const [, newSecFinding] = await pg.handle.db
      .insert(t.findings)
      .values([
        createFinding(oldSec!.id, 10),
        createFinding(newSec!.id, 12),
        createFinding(perf!.id, 11),
        createFinding(summary!.id, 13),
      ])
      .returning();

    return {
      pr,
      reviewIds: { oldSec: oldSec!.id, newSec: newSec!.id, perf: perf!.id, summary: summary!.id },
      newSecFindingId: newSecFinding!.id,
    };
  }

  it('marks only the newest review of each agent as the latest round, never a summary', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const { pr, reviewIds } = await setupReviewRounds();

    const reviews = (await app.inject({ method: 'GET', url: `/pulls/${pr.id}/reviews` })).json();

    const flagsById = Object.fromEntries(
      reviews.map((review: { id: string; is_latest_round: boolean }) => {
        return [review.id, review.is_latest_round];
      }),
    );
    expect(flagsById).toEqual({
      [reviewIds.oldSec]: false,
      [reviewIds.newSec]: true,
      [reviewIds.perf]: true,
      [reviewIds.summary]: false,
    });
  });

  it('GET /pulls/:id/smart-diff groups the files before and after a review, without a model or GitHub call', async () => {
    const models = {
      openai: new MockLLMProvider('openai'),
      anthropic: new MockLLMProvider('anthropic'),
      openrouter: new MockLLMProvider('openai'),
    };
    const github = new MockGitHubClient();
    const githubSpies = [
      vi.spyOn(github, 'getPullRequest'),
      vi.spyOn(github, 'listPullRequests'),
      vi.spyOn(github, 'readTextFile'),
    ];
    const app = await buildTestApp({ db: pg.handle.db, overrides: { llm: models, github } });
    onTestFinished(async () => {
      await app.close();
    });
    const readSmartDiff = async (prId: string) => {
      const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/smart-diff` });
      expect(res.statusCode).toBe(200);

      return SmartDiffResponse.parse(res.json());
    };
    const roles = ['core', 'tests', 'wiring', 'docs', 'boilerplate'];

    const { pr: unreviewedPr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const before = await readSmartDiff(unreviewedPr.id);

    expect(before.groups.map((group) => group.role)).toEqual(roles);
    expect(before.groups[0]!.files).toEqual([
      { path: 'src/config.ts', additions: 1, deletions: 0, finding_lines: [] },
    ]);
    expect(before.split_suggestion).toEqual({ too_big: false, total_lines: 1, proposed_splits: [] });

    const { pr, newSecFindingId } = await setupReviewRounds();
    const after = await readSmartDiff(pr.id);

    // Line 10 is from the older run and line 13 from the summary.
    expect(after.groups[0]!.files[0]!.finding_lines).toEqual([11, 12]);

    const dismissed = await app.inject({ method: 'POST', url: `/findings/${newSecFindingId}/dismiss` });
    expect(dismissed.statusCode).toBe(200);

    expect((await readSmartDiff(pr.id)).groups[0]!.files[0]!.finding_lines).toEqual([11]);
    expect(Object.values(models).flatMap((model) => model.calls)).toEqual([]);
    for (const spy of githubSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it('GET /pulls/:id/smart-diff answers 404 for an unknown PR or one of another workspace, and five empty groups without files', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const [otherWorkspace] = await pg.handle.db.insert(t.workspaces).values({ name: 'other' }).returning();
    const { pr: foreignPr } = await setupRepoAndPr(pg.handle.db, otherWorkspace!.id);
    const { pr: emptyPr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    await pg.handle.db.delete(t.prFiles).where(eq(t.prFiles.prId, emptyPr.id));

    for (const prId of [foreignPr.id, '00000000-0000-4000-8000-00000000dead']) {
      const res = await app.inject({ method: 'GET', url: `/pulls/${prId}/smart-diff` });

      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('not_found');
    }

    const empty = await app.inject({ method: 'GET', url: `/pulls/${emptyPr.id}/smart-diff` });

    expect(empty.statusCode).toBe(200);
    expect(empty.json().groups).toEqual(
      ['core', 'tests', 'wiring', 'docs', 'boilerplate'].map((role) => {
        return { role, files: [] };
      }),
    );
  });

  it('GET /pulls/:id/smart-diff puts each finding line on its own file, from this PR only', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const { pr: otherPr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    await pg.handle.db
      .insert(t.prFiles)
      .values({ prId: pr.id, path: 'src/auth.ts', additions: 7, deletions: 3 });

    const [sec, perf, foreign] = await pg.handle.db
      .insert(t.reviews)
      .values([
        { workspaceId, prId: pr.id, agentId: '00000000-0000-4000-8000-000000000001', kind: 'review' },
        { workspaceId, prId: pr.id, agentId: '00000000-0000-4000-8000-000000000002', kind: 'review' },
        { workspaceId, prId: otherPr.id, agentId: '00000000-0000-4000-8000-000000000003', kind: 'review' },
      ])
      .returning();
    const createFinding = (reviewId: string, file: string, startLine: number, acceptedAt: Date | null = null) => {
      return {
        reviewId,
        file,
        startLine,
        endLine: startLine,
        acceptedAt,
        severity: 'WARNING',
        category: 'bug',
        title: 'title',
        rationale: 'why',
        confidence: 0.9,
      };
    };
    await pg.handle.db.insert(t.findings).values([
      createFinding(sec!.id, 'src/config.ts', 20),
      createFinding(sec!.id, 'src/auth.ts', 8, new Date('2026-12-01T00:00:00Z')),
      createFinding(sec!.id, 'src/auth.ts', 2),
      createFinding(perf!.id, 'src/config.ts', 11),
      createFinding(perf!.id, 'src/auth.ts', 8),
      createFinding(foreign!.id, 'src/config.ts', 99),
    ]);

    const res = await app.inject({ method: 'GET', url: `/pulls/${pr.id}/smart-diff` });
    const diff = SmartDiffResponse.parse(res.json());

    expect(diff.groups[0]!.files).toEqual([
      { path: 'src/auth.ts', additions: 7, deletions: 3, finding_lines: [2, 8] },
      { path: 'src/config.ts', additions: 1, deletions: 0, finding_lines: [11, 20] },
    ]);
    expect(diff.split_suggestion.total_lines).toBe(11);
  });

  async function createRun(values: { agentId?: string | null; status: string; workspaceId?: string }) {
    const [run] = await pg.handle.db
      .insert(t.agentRuns)
      .values({ workspaceId: values.workspaceId ?? workspaceId, agentId: values.agentId, status: values.status })
      .returning();

    return run!;
  }

  async function createAgent(app: Awaited<ReturnType<typeof appWith>>, name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 'sec' },
    });

    return res.json<{ id: string }>();
  }

  it('GET /runs/:id returns a finished run with its verdict, score and findings, dismissed ones marked', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const agent = await createAgent(app, 'Run result');
    const started = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
    const runId = started.json().runs[0].run_id;
    await waitForPrRuns(pg.handle.db, pr.id, { expected: 1 });
    const finding = {
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      rationale: 'A live Stripe key is committed in source.',
      suggestion: 'Move the key to an environment variable.',
    };

    const before = await app.inject({ method: 'GET', url: `/runs/${runId}` });

    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({
      run_id: runId,
      agent_name: 'Run result',
      status: 'done',
      review: {
        verdict: 'request_changes',
        summary: 'Hardcoded Stripe secret introduced.',
        score: 65,
        findings: [{ ...finding, dismissed_at: null }],
      },
    });

    const [review] = await pg.handle.db.select().from(t.reviews).where(eq(t.reviews.runId, runId));
    const [row] = await pg.handle.db.select().from(t.findings).where(eq(t.findings.reviewId, review!.id));
    await app.inject({ method: 'POST', url: `/findings/${row!.id}/dismiss` });

    const after = await app.inject({ method: 'GET', url: `/runs/${runId}` });

    expect(after.json().review.findings).toEqual([
      { ...finding, dismissed_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/) },
    ]);
  });

  it('GET /runs/:id returns the findings in id order, whatever order they were saved or updated in', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const run = await createRun({ status: 'done' });
    const [review] = await pg.handle.db
      .insert(t.reviews)
      .values({ workspaceId, prId: pr.id, runId: run.id, kind: 'review' })
      .returning();
    const createFinding = (position: number) => {
      return {
        id: `00000000-0000-4000-9000-00000000000${position}`,
        reviewId: review!.id,
        title: `finding-${position}`,
        file: 'src/config.ts',
        startLine: 11,
        endLine: 11,
        severity: 'WARNING',
        category: 'bug',
        rationale: 'why',
        confidence: 0.9,
      };
    };
    await pg.handle.db.insert(t.findings).values([4, 2, 5, 1, 3].map(createFinding));
    // An updated row moves in the table, as when the user accepts a finding.
    await pg.handle.db
      .update(t.findings)
      .set({ acceptedAt: new Date('2026-12-01T00:00:00Z') })
      .where(eq(t.findings.id, createFinding(2).id));

    const res = await app.inject({ method: 'GET', url: `/runs/${run.id}` });

    expect(
      res.json().review.findings.map((finding: { title: string }) => {
        return finding.title;
      }),
    ).toEqual(['finding-1', 'finding-2', 'finding-3', 'finding-4', 'finding-5']);
  });

  it('GET /runs/:id returns a running run without its review, even when the review is already saved', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const run = await createRun({ status: 'running' });
    await pg.handle.db.insert(t.reviews).values({ workspaceId, prId: pr.id, runId: run.id, kind: 'review' });

    const res = await app.inject({ method: 'GET', url: `/runs/${run.id}` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ run_id: run.id, agent_name: null, status: 'running', review: null });
  });

  it('GET /runs/:id answers 404 for a run of another workspace and for an unknown run', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const [otherWorkspace] = await pg.handle.db.insert(t.workspaces).values({ name: 'run-owner' }).returning();
    const foreignRun = await createRun({ status: 'done', workspaceId: otherWorkspace!.id });

    for (const runId of [foreignRun.id, '00000000-0000-4000-8000-00000000dead']) {
      const res = await app.inject({ method: 'GET', url: `/runs/${runId}` });

      expect(res.statusCode).toBe(404);
      expect(res.json().error).toMatchObject({ code: 'not_found', message: 'Run not found' });
    }
  });

  it("GET /runs/:id takes this workspace's newest review of the run, never a summary", async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const { pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const [otherWorkspace] = await pg.handle.db.insert(t.workspaces).values({ name: 'review-owner' }).returning();
    const run = await createRun({ status: 'done' });
    const createReview = (summary: string, day: number, values: { kind?: 'summary'; workspaceId?: string } = {}) => {
      return {
        workspaceId,
        prId: pr.id,
        runId: run.id,
        kind: 'review' as const,
        summary,
        createdAt: new Date(Date.UTC(2026, 11, day)),
        ...values,
      };
    };
    await pg.handle.db
      .insert(t.reviews)
      .values([
        createReview('older', 1),
        createReview('newest of ours', 2),
        createReview('a summary', 3, { kind: 'summary' }),
        createReview('another workspace', 4, { workspaceId: otherWorkspace!.id }),
      ]);

    const res = await app.inject({ method: 'GET', url: `/runs/${run.id}` });

    expect(res.json().review.summary).toBe('newest of ours');
  });

  it('GET /runs/:id returns no review for a done run whose review is gone', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const run = await createRun({ status: 'done' });

    const res = await app.inject({ method: 'GET', url: `/runs/${run.id}` });

    expect(res.statusCode).toBe(200);
    expect(res.json().review).toBeNull();
  });

  it('GET /runs/:id has agent_name null once the agent is deleted', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const agent = await createAgent(app, 'Short lived');
    const run = await createRun({ status: 'done', agentId: agent.id });

    const before = await app.inject({ method: 'GET', url: `/runs/${run.id}` });
    const deleted = await app.inject({ method: 'DELETE', url: `/agents/${agent.id}` });
    const after = await app.inject({ method: 'GET', url: `/runs/${run.id}` });

    expect(before.json().agent_name).toBe('Short lived');
    expect(deleted.statusCode).toBeLessThan(300);
    expect(after.statusCode).toBe(200);
    expect(after.json().agent_name).toBeNull();
  });

  // ---- project documents ---------------------------------------------------

  const RULE_TEXT = 'RULE-MARKER: the `api/` module must not import `db/` directly.';

  /** A repository with a local copy, a PR, an agent, and a skill that is on for it. */
  async function setupDocumentReview() {
    const clone = await mkdtemp(join(tmpdir(), 'devdigest-run-'));
    await mkdir(join(clone, 'docs'));
    await writeFile(join(clone, 'docs', 'rules.md'), RULE_TEXT);
    await writeFile(join(clone, 'docs', 'skill.md'), 'SKILL-DOCUMENT');
    await writeFile(join(clone, 'docs', 'other-repo.md'), 'OTHER-REPO-DOCUMENT');
    const llm = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const app = await buildTestApp({
      db: pg.handle.db,
      overrides: { embedder: new MockEmbedder(), git: new MockGitClient({ diff: DIFF }), llm: { openai: llm } },
    });
    onTestFinished(async () => {
      await app.close();
      await rm(clone, { recursive: true, force: true });
    });
    const { repo, pr } = await setupRepoAndPr(pg.handle.db, workspaceId);
    await pg.handle.db.update(t.repos).set({ clonePath: clone }).where(eq(t.repos.id, repo.id));
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: {
          name: `Documents ${repoSeq}`,
          provider: 'openai',
          model: 'gpt-4.1',
          system_prompt: 'sec',
          repo_intel: false,
        },
      })
    ).json<{ id: string; repo_intel: boolean }>();
    expect(agent.repo_intel).toBe(false);
    const skillName = `layering-${repoSeq}`;
    const [skill] = await pg.handle.db
      .insert(t.skills)
      .values({
        workspaceId,
        name: skillName,
        description: 'd',
        type: 'rubric',
        source: 'manual',
        body: 'SKILL-BODY',
        enabled: true,
        injectionStatus: 'clean',
      })
      .returning();
    await pg.handle.db.insert(t.agentSkills).values({ agentId: agent.id, skillId: skill!.id, order: 0, enabled: true });

    async function review() {
      const callsBefore = llm.calls.length;
      const response = await app.inject({ method: 'POST', url: `/pulls/${pr.id}/review`, payload: { agentId: agent.id } });
      const runId = response.json<{ runs: { run_id: string }[] }>().runs[0]!.run_id;
      const trace = await waitForRunTrace(app, runId);
      const calls = llm.calls.slice(callsBefore).map((call) => {
        return (call.req as { messages: { role: string; content: string }[] }).messages;
      });
      const lines = trace.log.map((line) => line.msg);

      return { runId, trace, calls, lines };
    }

    return { app, llm, repo, pr, agentId: agent.id, skillId: skill!.id, skillName, review };
  }

  it('sends the documents of the agent and its skill for the PR repository, also with repo intel off, and records them', async () => {
    const setup = await setupDocumentReview();
    const { repo: otherRepo } = await setupRepoAndPr(pg.handle.db, workspaceId);
    const without = await setup.review();
    await pg.handle.db.insert(t.agentDocuments).values([
      { agentId: setup.agentId, repoId: setup.repo.id, path: 'docs/rules.md', order: 0 },
      { agentId: setup.agentId, repoId: otherRepo.id, path: 'docs/other-repo.md', order: 1 },
    ]);
    await pg.handle.db.insert(t.skillDocuments).values([
      { skillId: setup.skillId, repoId: setup.repo.id, path: 'docs/skill.md', order: 0 },
      { skillId: setup.skillId, repoId: setup.repo.id, path: 'docs/rules.md', order: 1 },
    ]);

    const { trace, calls, lines } = await setup.review();

    expect(without.calls).toHaveLength(1);
    expect(calls).toHaveLength(1);
    const user = calls[0]![1]!.content;
    expect(user).toContain('## Project context');
    expect(user).toContain(RULE_TEXT);
    expect(user.indexOf('docs/rules.md')).toBeLessThan(user.indexOf('docs/skill.md'));
    expect(user.split('RULE-MARKER')).toHaveLength(2);
    expect(user).not.toContain('OTHER-REPO-DOCUMENT');
    expect(trace.specs_read).toEqual(['docs/rules.md', 'docs/skill.md']);
    expect(trace.documents_sent).toEqual([
      { path: 'docs/rules.md', tokens: Math.ceil(RULE_TEXT.length / 4), from_agent: true, skills: [setup.skillName] },
      { path: 'docs/skill.md', tokens: 4, from_agent: false, skills: [setup.skillName] },
    ]);
    expect(trace.documents_skipped).toEqual([]);
    expect(trace.prompt_assembly.document_blocks?.map((block) => block.path)).toEqual([
      'docs/rules.md',
      'docs/skill.md',
    ]);
    expect(user).toContain(`<untrusted source="spec-0">\n${trace.prompt_assembly.document_blocks![0]!.text}\n</untrusted>`);
    expect(trace.prompt_assembly.skills).not.toContain('RULE-MARKER');
    const documentLines = lines.filter((line) => /docs\/(rules|skill)\.md/.test(line));
    expect(documentLines).toHaveLength(2);
    expect(documentLines[0]).toContain(`~${Math.ceil(RULE_TEXT.length / 4)} tokens`);
    expect(documentLines[1]).toContain('~4 tokens');
    expect(lines.join('\n')).not.toContain('RULE-MARKER');
  });

  it('skips unusable documents with their reason, keeps the prompt as without documents and still ends as done', async () => {
    const setup = await setupDocumentReview();
    const without = await setup.review();
    await pg.handle.db.insert(t.agentDocuments).values([
      { agentId: setup.agentId, repoId: setup.repo.id, path: 'docs/gone.md', order: 0 },
      { agentId: setup.agentId, repoId: setup.repo.id, path: 'docs/two\nlines.md', order: 1 },
    ]);

    const { runId, trace, calls, lines } = await setup.review();

    expect(calls).toEqual(without.calls);
    expect(trace.specs_read).toEqual([]);
    expect(trace.documents_sent).toEqual([]);
    expect(trace.documents_skipped).toEqual([
      { path: 'docs/gone.md', reason: 'missing' },
      { path: 'docs/two\nlines.md', reason: 'missing' },
    ]);
    expect(trace.prompt_assembly.document_blocks ?? null).toBeNull();
    expect(lines.filter((line) => line.includes('docs/gone.md'))).toEqual(['Skipped document docs/gone.md: missing']);
    expect(lines.filter((line) => line.includes('lines.md'))).toEqual([
      'Skipped document docs/two\\u{a}lines.md: missing',
    ]);
    const [run] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, runId));
    expect(run!.status).toBe('done');
  });

  it('lists the documents of a failed run and logs them, without their texts', async () => {
    const setup = await setupDocumentReview();
    await pg.handle.db.insert(t.agentDocuments).values([
      { agentId: setup.agentId, repoId: setup.repo.id, path: 'docs/rules.md', order: 0 },
      { agentId: setup.agentId, repoId: setup.repo.id, path: 'docs/gone.md', order: 1 },
    ]);
    const failingCall = vi.spyOn(setup.llm, 'completeStructured').mockRejectedValue(new Error('model is down'));

    const { runId, trace, lines } = await setup.review();

    expect(failingCall).toHaveBeenCalled();
    const [run] = await pg.handle.db.select().from(t.agentRuns).where(eq(t.agentRuns.id, runId));
    expect(run!.status).toBe('failed');
    expect(trace.specs_read).toEqual(['docs/rules.md']);
    expect(trace.documents_sent).toMatchObject([{ path: 'docs/rules.md', from_agent: true, skills: [] }]);
    expect(trace.documents_skipped).toEqual([{ path: 'docs/gone.md', reason: 'missing' }]);
    expect(trace.prompt_assembly.document_blocks ?? null).toBeNull();
    expect(JSON.stringify(trace)).not.toContain('RULE-MARKER');
    expect(lines.filter((line) => /docs\/(rules|gone)\.md/.test(line))).toHaveLength(2);
  });

  it('GET /runs/:id/trace answers 404 for a run of another workspace', async () => {
    const app = await appWith(REVIEW_FIXTURE);
    onTestFinished(async () => {
      await app.close();
    });
    const [other] = await pg.handle.db.insert(t.workspaces).values({ name: 'trace-other' }).returning();
    const foreign = await createRun({ status: 'done', workspaceId: other!.id });
    const own = await createRun({ status: 'done' });
    const trace = { log: [], specs_read: ['docs/SECRET.md'] };
    await pg.handle.db.insert(t.runTraces).values([
      { runId: foreign.id, trace },
      { runId: own.id, trace },
    ]);

    const hidden = await app.inject({ method: 'GET', url: `/runs/${foreign.id}/trace` });
    const shown = await app.inject({ method: 'GET', url: `/runs/${own.id}/trace` });

    expect(shown.statusCode).toBe(200);
    expect(hidden.statusCode).toBe(404);
    expect(hidden.body).not.toContain('SECRET');
  });
});
