import { describe, it, expect, vi } from 'vitest';
import type {
  LLMProvider,
  ScopedFinding,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';
import { MockLLMProvider, MockGitClient } from '../../server/src/adapters/mocks.js';
import { estimateTokens, reviewPullRequest, type ReviewIntent } from '../src/index.js';
import { parseUnifiedDiff } from '../../server/src/adapters/git/diff-parser.js';

/**
 * Engine-level test for reviewPullRequest (the core lifted out of the server's
 * runOneAgent). Uses the server's mock LLM + git so we exercise the real
 * assemble → completeStructured → reduce → grounding pipeline with no DB/SSE.
 */
describe('reviewPullRequest (engine)', () => {
  // One grounded finding (line 11 is in the MockGitClient diff) + one
  // hallucinated finding (line 999) the grounding gate must drop.
  const fixture = {
    verdict: 'request_changes',
    summary: 'secret key committed',
    score: 38,
    findings: [
      {
        id: 'f1',
        severity: 'CRITICAL',
        category: 'security',
        title: 'Hardcoded Stripe secret key',
        file: 'src/config.ts',
        start_line: 11,
        end_line: 11,
        rationale: 'sk_live in diff',
        confidence: 0.98,
        kind: 'finding',
      },
      {
        id: 'f-hallucinated',
        severity: 'WARNING',
        category: 'bug',
        title: 'phantom finding on a line not in the diff',
        file: 'src/config.ts',
        start_line: 999,
        end_line: 999,
        rationale: 'not real',
        confidence: 0.3,
        kind: 'finding',
      },
    ],
  };

  it('single-pass: assembles, grounds, drops the hallucinated finding', async () => {
    const llm = new MockLLMProvider('openai', { structured: fixture });
    const diff = await new MockGitClient().diff();

    const events: string[] = [];
    const outcome = await reviewPullRequest({
      systemPrompt: 'security reviewer',
      model: 'gpt-4.1',
      diff,
      llm,
      task: 'Review PR #482',
      onEvent: (e) => events.push(e.msg),
    });

    expect(outcome.mode).toBe('single-pass');
    expect(outcome.grounding).toBe('1/2 passed');
    expect(outcome.review.findings).toHaveLength(1);
    expect(outcome.review.findings[0]!.start_line).toBe(11);
    expect(outcome.dropped).toHaveLength(1);
    // Score is derived from the SURVIVING findings, not the model's self-reported
    // 38: one CRITICAL remains after grounding ⇒ 100 − 35 = 65.
    expect(outcome.review.score).toBe(65);
    // progress is surfaced (server bridges this onto SSE; runner logs it)
    expect(events.some((m) => m.includes('Citation grounding'))).toBe(true);
  });

  it('score is deterministic from findings: a clean approve scores 100', async () => {
    // Model "approves" but reports a nonsense low score (the cheap-model bug).
    // The engine must ignore that and score the zero findings as a perfect 100.
    const clean = { verdict: 'approve', summary: 'looks good', score: 10, findings: [] };
    const llm = new MockLLMProvider('openai', { structured: clean });
    const diff = await new MockGitClient().diff();

    const outcome = await reviewPullRequest({
      systemPrompt: 'security reviewer',
      model: 'deepseek/deepseek-v4-flash',
      diff,
      llm,
      task: 'Review PR #5',
    });

    expect(outcome.review.findings).toHaveLength(0);
    expect(outcome.review.score).toBe(100);
  });

  it('checkCancelled throwing aborts before the LLM call', async () => {
    const llm = new MockLLMProvider('openai', { structured: fixture });
    const diff = await new MockGitClient().diff();
    await expect(
      reviewPullRequest({
        systemPrompt: 's',
        model: 'gpt-4.1',
        diff,
        llm,
        checkCancelled: () => {
          throw new Error('cancelled');
        },
      }),
    ).rejects.toThrow('cancelled');
  });

  it('forwards sessionId to every LLM call (OpenRouter session grouping)', async () => {
    const seen: (string | undefined)[] = [];
    const recorder: LLMProvider = {
      id: 'openrouter',
      async completeStructured<T>(req): Promise<StructuredResult<T>> {
        seen.push(req.sessionId);
        return {
          data: fixture as unknown as T,
          model: req.model,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
          raw: '',
          attempts: 1,
        };
      },
      async listModels() {
        return [];
      },
      async complete() {
        throw new Error('not used');
      },
      async embed() {
        return [];
      },
    };
    const diff = await new MockGitClient().diff();
    await reviewPullRequest({ systemPrompt: 's', model: 'm', diff, llm: recorder, sessionId: 'sess-abc' });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s === 'sess-abc')).toBe(true);
  });
});

describe('reviewPullRequest — intent and scope filter', () => {
  const diff = parseUnifiedDiff(
    ['a', 'b']
      .map((name) => {
        return `diff --git a/src/${name}.ts b/src/${name}.ts\n--- a/src/${name}.ts\n+++ b/src/${name}.ts\n@@ -1,1 +1,2 @@\n const x = 1;\n+const diffMarker${name} = 2;`;
      })
      .join('\n'),
  );
  const intent: ReviewIntent = {
    summary: 'SUMMARY-MARKER',
    in_scope: ['IN-MARKER'],
    out_of_scope: ['OUT-MARKER'],
    confidence: 'high',
  };

  function createFinding(file: string, overrides: Partial<ScopedFinding>): ScopedFinding {
    return {
      id: overrides.title ?? 'f',
      severity: 'WARNING',
      category: 'bug',
      title: 'title',
      file,
      start_line: 2,
      end_line: 2,
      rationale: 'why',
      confidence: 0.9,
      ...overrides,
    };
  }

  const findingsByFile: Record<string, ScopedFinding[]> = {
    'src/a.ts': [
      createFinding('src/a.ts', { title: 'minor outside', category: 'perf', scope: 'out_of_scope' }),
      createFinding('src/a.ts', { title: 'inside', scope: 'in_scope' }),
    ],
    'src/b.ts': [
      createFinding('src/b.ts', { title: 'leak outside', category: 'security', scope: 'out_of_scope' }),
    ],
  };

  /** Answers with the findings of every file whose diff is in the prompt, through the given schema. */
  function createModel() {
    const requests: StructuredRequest<unknown>[] = [];
    const llm = new MockLLMProvider('openai');
    vi.spyOn(llm, 'completeStructured').mockImplementation(async <T>(request: StructuredRequest<T>) => {
      requests.push(request as StructuredRequest<unknown>);
      const user = request.messages[1]!.content;
      const findings = Object.entries(findingsByFile).flatMap(([file, list]) => {
        return user.includes(`diff --git a/${file}`) ? list : [];
      });
      const data = request.schema.parse({
        verdict: 'request_changes',
        summary: 'mentions minor outside',
        score: 1,
        findings,
      }) as T;
      const result: StructuredResult<T> = {
        data,
        model: request.model,
        tokensIn: 100,
        tokensOut: 50,
        costUsd: 0.001,
        raw: '{}',
        attempts: 1,
      };

      return result;
    });

    return { llm, requests };
  }

  async function review(strategy: 'single-pass' | 'map-reduce', reviewIntent?: ReviewIntent) {
    const { llm, requests } = createModel();
    const events: string[] = [];
    const outcome = await reviewPullRequest({
      systemPrompt: 'SYSTEM-MARKER',
      model: 'gpt-4.1',
      diff,
      llm,
      strategy,
      intent: reviewIntent,
      onEvent: (event) => {
        events.push(event.msg);
      },
    });
    const titles = outcome.review.findings.map((finding) => {
      return finding.title;
    });

    return { outcome, titles, events, requests };
  }

  it.each(['single-pass', 'map-reduce'] as const)(
    '%s: keeps labels, hides the minor out-of-scope finding and scores only what is visible',
    async (strategy) => {
      const { outcome, titles, events, requests } = await review(strategy, intent);

      expect(requests).toHaveLength(strategy === 'map-reduce' ? 2 : 1);
      expect(titles).toEqual(['inside', 'leak outside']);
      expect(
        outcome.review.findings.map((finding) => {
          return finding.scope;
        }),
      ).toEqual(['in_scope', 'out_of_scope']);
      // Two visible warnings: the hidden third one costs nothing.
      const visibleOnly = await review(strategy, { ...intent, confidence: 'low' });
      expect(visibleOnly.outcome.review.score).toBeLessThan(outcome.review.score);
      expect(outcome.review.verdict).toBe('request_changes');
      expect(outcome.review.summary).toContain('mentions minor outside');
      expect(events).toContain('scope filter hid "minor outside" in src/a.ts');
      expect(events).toContain('Scope filter: 2 kept (1 tagged out of scope), 1 hidden, 0 duplicate');
    },
  );

  it('sends the same documents with every call of one file each, and makes no extra call for them', async () => {
    const specs = [{ path: 'specs/layers.md', text: 'RULE-MARKER' }];
    const without = createModel();
    await reviewPullRequest({ systemPrompt: 's', model: 'm', diff, llm: without.llm, strategy: 'map-reduce' });
    const given = createModel();
    await reviewPullRequest({ systemPrompt: 's', model: 'm', diff, llm: given.llm, strategy: 'map-reduce', specs });

    const readContext = (user: string) => {
      return user.slice(user.indexOf('## Project context'), user.indexOf('## Diff to review'));
    };
    const contexts = given.requests.map((request) => readContext(request.messages[1]!.content));

    expect(given.requests).toHaveLength(2);
    expect(without.requests).toHaveLength(2);
    expect(contexts[0]).toContain('RULE-MARKER');
    expect(contexts[0]).toContain('specs/layers.md');
    expect(contexts[1]).toBe(contexts[0]);
  });

  it.each<[string, ReviewIntent | undefined, string]>([
    ['low confidence', { ...intent, confidence: 'low' }, 'Scope filter off: low confidence'],
    ['no intent', undefined, 'Scope filter off: no intent'],
  ])('with %s hides and labels nothing', async (_name, reviewIntent, line) => {
    const { outcome, titles, events, requests } = await review('single-pass', reviewIntent);

    expect(titles).toEqual(['minor outside', 'inside', 'leak outside']);
    // The `Review` answer format has no `scope`, so none comes back.
    expect(
      outcome.review.findings.filter((finding) => {
        return finding.scope !== undefined;
      }),
    ).toEqual([]);
    expect(requests.map((request) => request.schemaName)).toEqual(['Review']);
    expect(events).toContain(line);
  });

  it('logs each call with sizes and cost, and never prompt text', async () => {
    const { events, requests } = await review('single-pass', intent);
    const [system, user] = requests[0]!.messages;
    const total = estimateTokens(system!.content) + estimateTokens(user!.content);
    const callLine = events.find((line) => {
      return line.startsWith('Review call → ');
    });

    expect(callLine).toContain(`gpt-4.1, ~${total} tokens: `);
    expect(callLine).toContain(`system ~${estimateTokens(system!.content)}`);
    expect(callLine).toContain('intent ~');
    expect(callLine).toContain('diff ~');
    expect(events).toContain('Review call done: 100 in / 50 out tokens, cost $0.001000');

    const log = events.join('\n');
    expect(log).not.toMatch(/SYSTEM-MARKER|SUMMARY-MARKER|IN-MARKER|OUT-MARKER|diffMarker/);
  });
});
