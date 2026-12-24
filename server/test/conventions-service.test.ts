import { describe, it, expect, vi } from 'vitest';
import type { ChatMessage, ConventionCandidate, StructuredRequest } from '@devdigest/shared';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import { ConfigError } from '../src/platform/errors.js';
import { SOURCE_FILE_MAX_CHARS } from '../src/modules/conventions/constants.js';
import { ConventionsService, type ConventionsServiceDeps } from '../src/modules/conventions/service.js';
import type { ConventionIdentity, ScanResult, VerifiedConvention } from '../src/modules/conventions/types.js';

const FILES: Record<string, string> = {
  'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
  'web/.prettierrc': '{ "semi": false }',
  'web/src/api.ts': 'export const load = async () => {\n  return await http.get("/items");\n};',
  'web/src/store.ts': 'export const useStore = createStore(initialState);',
};

const VALID_CANDIDATE = {
  rule: 'Use async/await for requests',
  category: 'async code',
  evidence_path: 'web/src/api.ts',
  evidence_snippet: 'return await http.get("/items");',
  confidence: 0.9,
};

const logger = { info: vi.fn(), warn: vi.fn() };

function buildLlm(conventions: unknown): MockLLMProvider {
  return new MockLLMProvider('openai', { structuredBySchema: { ConventionExtraction: { conventions } } });
}

function setup(options: {
  llm?: MockLLMProvider;
  files?: Record<string, string>;
  candidates?: ConventionCandidate[];
  samples?: string[];
  /** What the store hands `selectNew` from inside its transaction. */
  decided?: ConventionIdentity[];
  clonePath?: string | null;
  deps?: Partial<ConventionsServiceDeps>;
} = {}) {
  const llm = options.llm ?? buildLlm([VALID_CANDIDATE]);
  const files = options.files ?? FILES;
  const savedScans: (ScanResult & { conventions: VerifiedConvention[] })[] = [];
  const getLlm = vi.fn(async (_provider: string) => {
    return llm;
  });
  const readHeadCommit = vi.fn(async (_repo: { owner: string; name: string }) => {
    return 'A1B2C3D4E5F6';
  });
  const getConventionSamples = vi.fn(async () => {
    return options.samples ?? ['web/src/api.ts', 'web/src/store.ts', 'web/src/deleted.ts'];
  });
  const service = new ConventionsService({
    store: {
      findRepo: async (_workspaceId, repoId) => {
        return repoId === 'repo-1'
          ? { id: repoId, owner: 'acme', name: 'web', clonePath: options.clonePath === undefined ? '/clone' : options.clonePath }
          : undefined;
      },
      getOverview: async () => {
        return { candidates: options.candidates ?? [], last_scan: null };
      },
      saveScan: async (_workspaceId, _repoId, scan) => {
        const conventions = scan.selectNew(options.decided ?? []);
        savedScans.push({ ...scan, conventions });

        return conventions.length;
      },
      updateConvention: async () => {
        return undefined;
      },
    },
    samplePaths: { getConventionSamples },
    readHeadCommit,
    readCloneFile: async (_clonePath, path) => {
      return files[path] ?? null;
    },
    featureModels: {
      resolve: async (_workspaceId, featureId) => {
        return { provider: 'openai', model: `${featureId}-model` };
      },
    },
    getLlm,
    ...options.deps,
  });
  const extract = (repoId = 'repo-1') => {
    return service.extractConventions('workspace-1', repoId, logger);
  };

  return { service, extract, llm, savedScans, getLlm, getConventionSamples, readHeadCommit };
}

function getRequests(llm: MockLLMProvider): StructuredRequest<unknown>[] {
  return llm.calls.map((call) => {
    return call.req as StructuredRequest<unknown>;
  });
}

function getUserPrompt(llm: MockLLMProvider): string {
  const message = getRequests(llm)[0]?.messages.find((item: ChatMessage) => {
    return item.role === 'user';
  });

  return message?.content ?? '';
}

describe('ConventionsService.extractConventions', () => {
  it('makes exactly one model call, with the workspace’s conventions model and no repair retry', async () => {
    const { extract, llm, getLlm, getConventionSamples } = setup();
    await extract();

    expect(getConventionSamples).toHaveBeenCalledWith('repo-1', 12);
    expect(getLlm.mock.calls).toEqual([['openai']]);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]?.method).toBe('completeStructured');
    expect(getRequests(llm)[0]).toMatchObject({
      model: 'conventions-model',
      schemaName: 'ConventionExtraction',
      maxRetries: 0,
    });
  });

  it('sends the sampled files and the configs next to them, and skips files that are gone', async () => {
    const { extract, llm, savedScans } = setup();
    await extract();
    const prompt = getUserPrompt(llm);

    expect(prompt).toContain('File: tsconfig.json');
    expect(prompt).toContain('File: web/.prettierrc');
    expect(prompt).toContain('File: web/src/api.ts');
    expect(prompt).not.toContain('web/src/deleted.ts');
    expect(savedScans[0]?.sampleCount).toBe(2);
  });

  it('works without any config file', async () => {
    const { extract, llm, savedScans } = setup({ files: { 'web/src/api.ts': FILES['web/src/api.ts']! } });
    await extract();

    expect(getUserPrompt(llm)).not.toContain('## Config files');
    expect(savedScans[0]?.conventions).toHaveLength(1);
  });

  it('saves only candidates whose evidence is in the files that were sent', async () => {
    const llm = buildLlm([
      VALID_CANDIDATE,
      { ...VALID_CANDIDATE, rule: 'Missing file', evidence_path: 'web/src/deleted.ts' },
      { ...VALID_CANDIDATE, rule: 'Invented code', evidence_snippet: 'return await axios.get(url);' },
      { ...VALID_CANDIDATE, rule: 'Blank evidence', evidence_snippet: '' },
    ]);
    const { extract, savedScans } = setup({ llm });
    await extract();

    expect(savedScans).toHaveLength(1);
    expect(savedScans[0]?.conventions).toEqual([
      {
        rule: 'Use async/await for requests',
        category: 'async code',
        evidencePath: 'web/src/api.ts',
        evidenceSnippet: '  return await http.get("/items");',
        evidenceStartLine: 2,
        evidenceEndLine: 2,
        confidence: 0.9,
      },
    ]);
  });

  it('saves the commit the files were read from, and scans without it when HEAD can’t be used', async () => {
    const withCommit = setup();
    await withCommit.extract();
    expect(withCommit.savedScans[0]?.commitSha).toBe('a1b2c3d4e5f6');
    expect(withCommit.readHeadCommit).toHaveBeenCalledWith(expect.objectContaining({ owner: 'acme', name: 'web' }));

    logger.warn.mockClear();
    const moved = setup({
      deps: {
        readHeadCommit: vi.fn().mockResolvedValueOnce('aaaa1111').mockResolvedValueOnce('bbbb2222'),
      },
    });
    await moved.extract();
    expect(moved.savedScans[0]?.commitSha).toBeNull();
    expect(moved.savedScans[0]?.conventions).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ before: 'aaaa1111', after: 'bbbb2222' }),
      expect.stringContaining('HEAD moved'),
    );

    logger.warn.mockClear();
    const secondReadFails = setup({
      deps: {
        readHeadCommit: vi.fn().mockResolvedValueOnce('aaaa1111').mockRejectedValueOnce(new Error('index.lock exists')),
      },
    });
    await secondReadFails.extract();
    expect(secondReadFails.savedScans[0]?.commitSha).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('could not read HEAD'));
    expect(logger.warn).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining('HEAD moved'));

    const readUnreadableHead = vi.fn().mockRejectedValue(new Error('not a git repository'));
    const unreadable = setup({ deps: { readHeadCommit: readUnreadableHead } });
    await unreadable.extract();
    expect(unreadable.savedScans[0]).toMatchObject({ commitSha: null });
    expect(readUnreadableHead).toHaveBeenCalledTimes(1);
    expect(unreadable.savedScans[0]?.conventions).toHaveLength(1);

    const notACommit = setup({
      deps: {
        readHeadCommit: async () => {
          return 'main"><script>';
        },
      },
    });
    await notACommit.extract();
    expect(notACommit.savedScans[0]?.commitSha).toBeNull();
  });

  it('records a scan that found nothing', async () => {
    const { extract, savedScans } = setup({ llm: buildLlm([]) });
    await extract();

    expect(savedScans[0]).toMatchObject({ conventions: [], sampleCount: 2 });
  });

  it('tells the model which rules are decided, without the pending ones', async () => {
    const decided: ConventionCandidate = {
      ...VALID_CANDIDATE,
      id: 'c1',
      rule: 'Reworded by the user',
      evidence_start_line: 2,
      evidence_end_line: 2,
      evidence_commit_sha: null,
      status: 'rejected',
    };
    const pending: ConventionCandidate = { ...decided, id: 'c2', rule: 'Still pending', evidence_path: 'x.ts', status: 'pending' };
    const { extract, llm } = setup({ candidates: [decided, pending] });
    await extract();

    expect(getUserPrompt(llm)).toContain('- Reworded by the user');
    expect(getUserPrompt(llm)).not.toContain('Still pending');
  });

  it('cuts a long file once, for the prompt and for the evidence check', async () => {
    const visibleLine = 'const visible = load();';
    const hiddenLine = 'const hidden = load();';
    const filler = '// filler\n'.repeat(SOURCE_FILE_MAX_CHARS / 10);
    const llm = buildLlm([
      { ...VALID_CANDIDATE, rule: 'Seen', evidence_snippet: visibleLine },
      { ...VALID_CANDIDATE, rule: 'Never sent', evidence_snippet: hiddenLine },
    ]);
    const { extract, savedScans } = setup({
      llm,
      files: { 'web/src/api.ts': `${visibleLine}\n${filler}${hiddenLine}` },
    });
    await extract();

    expect(getUserPrompt(llm)).toContain(visibleLine);
    expect(getUserPrompt(llm)).not.toContain(hiddenLine);
    expect(
      savedScans[0]?.conventions.map((convention) => {
        return convention.rule;
      }),
    ).toEqual(['Seen']);
  });

  it('saves nothing that repeats a decided convention, by rule or by evidence', async () => {
    const llm = buildLlm([
      VALID_CANDIDATE,
      { ...VALID_CANDIDATE, rule: 'Use await for requests!', evidence_path: 'web/src/store.ts', evidence_snippet: 'export const useStore = createStore(initialState);' },
      { ...VALID_CANDIDATE, rule: 'A new rule', evidence_path: 'web/src/store.ts', evidence_snippet: 'export const useStore = createStore(initialState);' },
    ]);
    const decided: ConventionIdentity[] = [
      { rule: 'Reworded by the user', evidencePath: 'web/src/api.ts', evidenceSnippet: '  return await http.get("/items");' },
      { rule: 'use await for requests', evidencePath: 'other.ts', evidenceSnippet: 'other();' },
    ];
    const { extract, savedScans } = setup({ llm, decided });
    await extract();

    expect(
      savedScans[0]?.conventions.map((convention) => {
        return convention.rule;
      }),
    ).toEqual(['A new rule']);
  });

  it('turns an answer that doesn’t match the schema into a 502 and saves nothing', async () => {
    const llm = buildLlm([{ rule: 'No evidence at all' }]);
    const { extract, savedScans } = setup({ llm });

    await expect(extract()).rejects.toMatchObject({ statusCode: 502, code: 'external_service_error' });
    expect(llm.calls).toHaveLength(1);
    expect(savedScans).toEqual([]);
  });

  it('hides the provider’s error text from the response', async () => {
    const llm = buildLlm([]);
    vi.spyOn(llm, 'completeStructured').mockRejectedValue(new Error('Incorrect API key: sk-secret'));
    const error = await setup({ llm })
      .extract()
      .catch((caught: Error) => {
        return caught;
      });

    expect(error).toMatchObject({ statusCode: 502 });
    expect(JSON.stringify(error) + (error as Error).message).not.toContain('sk-secret');
  });

  it('keeps the original error when the API key is missing', async () => {
    const { extract } = setup({
      deps: {
        getLlm: async () => {
          throw new ConfigError('OPENAI_API_KEY is not configured');
        },
      },
    });

    await expect(extract()).rejects.toMatchObject({ code: 'config_error' });
  });

  it('refuses a repo that is unknown, not cloned, not indexed or unreadable, without calling the model', async () => {
    const unknown = setup();
    await expect(unknown.extract('other')).rejects.toMatchObject({ statusCode: 404 });

    const setups = [setup({ clonePath: null }), setup({ samples: [] }), setup({ files: {} })];
    for (const { extract, llm } of setups) {
      await expect(extract()).rejects.toMatchObject({ statusCode: 400 });
      expect(llm.calls).toHaveLength(0);
    }
  });

  it('refuses a second scan of the same repo while one is running, then allows it again', async () => {
    const { extract, llm } = setup();
    const firstScan = extract();

    await expect(extract()).rejects.toMatchObject({ statusCode: 409 });
    await firstScan;
    await extract();

    expect(llm.calls).toHaveLength(2);
  });

  it('allows a new scan after a failed one', async () => {
    const llm = buildLlm([VALID_CANDIDATE]);
    vi.spyOn(llm, 'completeStructured').mockRejectedValueOnce(new Error('down'));
    const { extract, savedScans } = setup({ llm });

    await expect(extract()).rejects.toMatchObject({ statusCode: 502 });
    await extract();

    expect(savedScans).toHaveLength(1);
  });
});
