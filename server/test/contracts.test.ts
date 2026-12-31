import { describe, it, expect } from 'vitest';
import {
  Review,
  Finding,
  Intent,
  BlastRadius,
  Risks,
  PrBrief,
  PrHistory,
  SmartDiff,
  Conformance,
  Onboarding,
  EvalRun,
  MemoryItem,
  RunTrace,
  Settings,
  Repo,
  PrDetail,
  ConventionCandidate,
} from '@devdigest/shared';

/**
 * Contract tests — parse/round-trip the fixtures from data.jsx/data2.jsx
 * so feature agents can rely on the schemas matching the prototype data.
 */
describe('AI contracts parse fixtures', () => {
  it('Review + Finding (data.jsx VERDICT/FINDINGS)', () => {
    const review = Review.parse({
      verdict: 'request_changes',
      summary: 'Two blockers before merge.',
      score: 61,
      findings: [
        {
          id: 'f1',
          severity: 'CRITICAL',
          category: 'security',
          title: 'Hardcoded Stripe secret key in commit',
          file: 'src/config.ts',
          start_line: 12,
          end_line: 12,
          rationale: 'Line 12 contains a literal `sk_live_` Stripe key.',
          suggestion: 'Move to env and rotate.',
          confidence: 0.98,
          kind: 'secret_leak',
        },
      ],
    });
    expect(review.findings).toHaveLength(1);
    expect(review.score).toBe(61);
  });

  it('lethal-trifecta Finding variant', () => {
    const f = Finding.parse({
      id: 'f2',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Lethal trifecta',
      file: 'src/api/public/webhooks.ts',
      start_line: 61,
      end_line: 74,
      rationale: 'all three legs present',
      confidence: 0.79,
      kind: 'lethal_trifecta',
      trifecta_components: ['private_data_access', 'untrusted_input', 'exfil_path'],
      evidence: [{ component: 'untrusted_input', file: 'src/api/public/webhooks.ts', line: 61 }],
    });
    expect(f.trifecta_components).toContain('exfil_path');
  });

  it('Intent / BlastRadius / Risks / PrHistory', () => {
    expect(() =>
      Intent.parse({ summary: 'x', in_scope: ['a'], out_of_scope: ['b'] }),
    ).not.toThrow();
    expect(() =>
      BlastRadius.parse({
        changed_symbols: [{ name: 'rateLimit', file: 'a.ts', kind: 'function' }],
        downstream: [
          {
            symbol: 'rateLimit',
            callers: [{ name: 'publicRouter', file: 'b.ts', line: 23 }],
            endpoints_affected: ['GET /x'],
            crons_affected: ['c'],
          },
        ],
        summary: 's',
      }),
    ).not.toThrow();
    expect(() =>
      Risks.parse({
        risks: [{ kind: 'security', title: 't', explanation: 'e', severity: 'high', file_refs: [] }],
      }),
    ).not.toThrow();
    expect(() =>
      PrHistory.parse({
        history: [
          {
            pr_number: 401,
            title: 't',
            merged_at: '2026-03-18',
            author: 'a',
            files_overlap: [],
            notes: 'n',
          },
        ],
      }),
    ).not.toThrow();
  });

  it('PrBrief needs a summary, risks and review focus, and a known risk kind (AC-53, AC-12)', () => {
    const brief = {
      summary: 's',
      risks: [{ kind: 'db_migration', title: 't', explanation: 'e', severity: 'high', file_refs: ['a.ts'] }],
      review_focus: [{ file: 'a.ts', line: 12, reason: 'r' }],
    };

    expect(PrBrief.parse(brief)).toEqual(brief);
    for (const key of ['summary', 'risks', 'review_focus'] as const) {
      const { [key]: _removed, ...incomplete } = brief;
      expect(PrBrief.safeParse(incomplete).success, key).toBe(false);
    }
    expect(PrBrief.safeParse({ ...brief, review_focus: [{ file: 'a.ts', line: 1.5, reason: 'r' }] }).success).toBe(false);
    expect(Risks.safeParse({ risks: [{ ...brief.risks[0], kind: 'concurrency' }] }).success).toBe(false);
  });

  it('SmartDiff (data.jsx DIFF)', () => {
    const d = SmartDiff.parse({
      groups: [
        {
          role: 'core',
          files: [{ path: 'a.ts', additions: 84, deletions: 0, finding_lines: [28, 52] }],
        },
      ],
      split_suggestion: { too_big: false, total_lines: 285, proposed_splits: [] },
    });
    expect(d.groups[0]!.role).toBe('core');
  });

  it('SmartDiff accepts the five file roles and refuses an unknown one', () => {
    const createDiff = (roles: string[]) => {
      return {
        groups: roles.map((role) => {
          return { role, files: [] };
        }),
        split_suggestion: { too_big: false, total_lines: 0, proposed_splits: [] },
      };
    };

    const roles = ['core', 'tests', 'wiring', 'docs', 'boilerplate'];

    expect(SmartDiff.safeParse(createDiff(roles)).success).toBe(true);
    expect(SmartDiff.safeParse(createDiff(['styles'])).success).toBe(false);
  });

  it('Conformance / Onboarding / EvalRun / MemoryItem', () => {
    expect(() =>
      Conformance.parse({
        spec_id: 's1',
        spec_title: 'Spec',
        items: [{ requirement: 'r', status: 'implemented' }],
        completeness_pct: 80,
      }),
    ).not.toThrow();
    expect(() =>
      Onboarding.parse({
        sections: [{ kind: 'architecture', title: 'T', body: 'b', links: [] }],
      }),
    ).not.toThrow();
    expect(() =>
      EvalRun.parse({
        recall: 0.82,
        precision: 0.91,
        citation_accuracy: 0.95,
        traces_passed: 17,
        traces_total: 20,
        duration_ms: 12000,
        cost_usd: 0.23,
        per_trace: [{ name: 't01', pass: true, expected: 'x', actual: 'x' }],
      }),
    ).not.toThrow();
    expect(() =>
      MemoryItem.parse({
        content: 'c',
        scope: 'team',
        kind: 'decision',
        confidence: 0.92,
        sources: [{ pr: 401, context: 'ctx' }],
      }),
    ).not.toThrow();
  });

  it('RunTrace (data2.jsx TRACE single-document)', () => {
    const trace = RunTrace.parse({
      config: { agent: 'Security Reviewer', version: 'v7', model: 'gpt-4.1', pr: 482, source: 'local' },
      stats: { duration_ms: 8200, tokens_in: 14820, tokens_out: 1240, findings: 3, grounding: '3/3 passed' },
      prompt_assembly: { system: 's', user: 'u' },
      tool_calls: [{ tool: 'read_file', args: "'src/config.ts'", meta: '1,240 bytes', ms: 120 }],
      raw_output: '{}',
      memory_pulled: [{ pr: 288, text: 'verified via stripe-signature' }],
      specs_read: ['specs/security-baseline.md'],
      log: [{ t: '00.00', kind: 'info', msg: 'started' }],
    });
    expect(trace.tool_calls).toHaveLength(1);
  });
});

describe('platform DTOs', () => {
  it('Settings defaults + passthrough', () => {
    const s = Settings.parse({ extra_key: 'x' });
    expect(s.theme).toBe('dark');
    expect((s as Record<string, unknown>).extra_key).toBe('x');
  });

  it('Repo + PrDetail', () => {
    expect(() =>
      Repo.parse({
        id: 'r1',
        workspace_id: 'w1',
        owner: 'acme',
        name: 'payments-api',
        full_name: 'acme/payments-api',
        default_branch: 'main',
        clone_path: null,
        last_polled_at: null,
        created_by: null,
      }),
    ).not.toThrow();
    expect(() =>
      PrDetail.parse({
        number: 482,
        title: 't',
        author: 'a',
        branch: 'b',
        base: 'main',
        head_sha: 'sha',
        additions: 1,
        deletions: 0,
        files_count: 1,
        status: 'open',
        files: [],
        commits: [],
      }),
    ).not.toThrow();
  });
});

describe('ConventionCandidate', () => {
  it('accepts a hex commit id or null for the GitHub link, and nothing else', () => {
    const candidate = {
      id: 'c1',
      rule: 'Use async/await',
      category: 'async',
      evidence_path: 'src/a.ts',
      evidence_snippet: 'await load();',
      evidence_start_line: 1,
      evidence_end_line: 1,
      confidence: 0.5,
      status: 'pending',
    };

    expect(ConventionCandidate.safeParse({ ...candidate, evidence_commit_sha: 'a1b2c3d' }).success).toBe(true);
    expect(ConventionCandidate.safeParse({ ...candidate, evidence_commit_sha: null }).success).toBe(true);
    expect(ConventionCandidate.safeParse({ ...candidate, evidence_commit_sha: 'main' }).success).toBe(false);
    expect(ConventionCandidate.safeParse({ ...candidate, evidence_commit_sha: 'A1B2C3D' }).success).toBe(false);
    expect(ConventionCandidate.safeParse({ ...candidate, evidence_commit_sha: 'a'.repeat(41) }).success).toBe(false);
    expect(ConventionCandidate.safeParse({ ...candidate, evidence_commit_sha: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('RunTrace from before project documents, and one with the document lists and blocks', () => {
    const before = {
      config: { agent: 'a', version: 'v1', model: 'm', pr: 1, source: 'local' },
      stats: { duration_ms: 1, tokens_in: 1, tokens_out: 1, findings: 0, grounding: '0/0 passed' },
      prompt_assembly: { system: 's', user: 'u' },
      tool_calls: [],
      raw_output: '',
      memory_pulled: [],
      specs_read: [],
      log: [],
    };
    const withDocuments = {
      ...before,
      specs_read: ['docs/a.md'],
      prompt_assembly: {
        system: 's',
        user: 'u',
        document_blocks: [{ path: 'docs/a.md', tokens: 3, text: 'Document: docs/a.md' }],
      },
      documents_sent: [{ path: 'docs/a.md', tokens: 3, from_agent: false, skills: ['one'] }],
      documents_skipped: [{ path: 'docs/b.md', reason: 'too_large' }],
    };

    const parsedBefore = RunTrace.parse(before);
    expect(parsedBefore.documents_sent ?? null).toBeNull();
    expect(parsedBefore.documents_skipped ?? null).toBeNull();
    expect(RunTrace.parse(withDocuments)).toMatchObject({
      documents_sent: withDocuments.documents_sent,
      documents_skipped: withDocuments.documents_skipped,
      prompt_assembly: { document_blocks: withDocuments.prompt_assembly.document_blocks },
    });
  });
});
