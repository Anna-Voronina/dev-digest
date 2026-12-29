/** BlastService over fake ports: the PR lookup, the one read of the index, the log and the errors. */
import { describe, it, expect, vi } from 'vitest';
import { BlastService, type BlastServiceDeps } from '../src/modules/blast/service.js';
import type { BlastPr, IndexBlast } from '../src/modules/blast/types.js';
import { MockGitHubClient } from '../src/adapters/mocks.js';
import { AppError, ExternalServiceError, NotFoundError } from '../src/platform/errors.js';

const PR: BlastPr = {
  id: 'pr-1',
  number: 12,
  filesCount: 3,
  repoId: 'repo-1',
  repo: { owner: 'acme', name: 'app' },
  files: [
    { path: 'src/a.ts', additions: 1, deletions: 0 },
    { path: 'src/b.ts', additions: 9, deletions: 0 },
  ],
};

const BLAST: IndexBlast = {
  changedSymbols: [{ file: 'src/a.ts', name: 'go', kind: 'function', callerCount: 0 }],
  callers: [],
  factsByFile: {},
  indexStatus: 'full',
  indexedSha: 'abc123',
  notIndexedFiles: [],
  degraded: false,
};

function createService(overrides: { pr?: BlastPr | null; getGitHub?: BlastServiceDeps['getGitHub'] } = {}) {
  const pr = overrides.pr === undefined ? PR : overrides.pr;
  const prStore = { findPr: vi.fn(async () => pr ?? undefined) };
  const indexReader = { getBlastRadius: vi.fn(async () => BLAST) };
  const getGitHub = overrides.getGitHub ?? (async () => new MockGitHubClient());

  return { service: new BlastService({ prStore, indexReader, getGitHub }), prStore, indexReader };
}

describe('BlastService.getBlastRadius', () => {
  it('reads the index once for the saved files and writes one log line', async () => {
    const { service, prStore, indexReader } = createService();
    const logger = { info: vi.fn() };

    await service.getBlastRadius('ws-1', 'pr-1', logger);

    expect(prStore.findPr).toHaveBeenCalledWith('ws-1', 'pr-1');
    expect(indexReader.getBlastRadius).toHaveBeenCalledTimes(1);
    expect(indexReader.getBlastRadius).toHaveBeenCalledWith('repo-1', ['src/a.ts', 'src/b.ts']);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls[0]![0]).toEqual({
      prId: 'pr-1',
      indexStatus: 'full',
      indexedSha: 'abc123',
      changedFiles: 2,
      totals: { symbols: 1, callers: 0, endpoints: 0, crons: 0 },
      durationMs: expect.any(Number),
    });
  });

  it('still reads the index once for a PR without saved files', async () => {
    const { service, indexReader } = createService({ pr: { ...PR, files: [] } });

    const map = await service.getBlastRadius('ws-1', 'pr-1', { info: vi.fn() });

    expect(indexReader.getBlastRadius).toHaveBeenCalledTimes(1);
    expect(map.coverage).toMatchObject({ files_total: 3, files_saved: 0 });
  });

  it('answers an unknown PR with NotFoundError, without reading the index', async () => {
    const { service, indexReader } = createService({ pr: null });

    await expect(service.getBlastRadius('ws-1', 'pr-1', { info: vi.fn() })).rejects.toBeInstanceOf(NotFoundError);
    expect(indexReader.getBlastRadius).not.toHaveBeenCalled();
  });
});

describe('BlastService.getPriorPulls', () => {
  it('asks GitHub about the saved files, the largest first, and says how many it checked', async () => {
    const github = new MockGitHubClient();
    const { service } = createService({ getGitHub: async () => github });

    const answer = await service.getPriorPulls('ws-1', 'pr-1', { error: vi.fn() });

    expect(github.historyRequests).toEqual([{ n: 12, paths: ['src/b.ts', 'src/a.ts'] }]);
    expect(answer).toEqual({ history: [], files_checked: 2, files_total: 3 });
  });

  it('answers `github_unavailable` without a token', async () => {
    const { service } = createService({
      getGitHub: async () => {
        throw new Error('GITHUB_TOKEN is not set');
      },
    });

    const logger = { error: vi.fn() };

    const failure = await service.getPriorPulls('ws-1', 'pr-1', logger).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({ code: 'github_unavailable', statusCode: 400 });
    expect(logger.error).not.toHaveBeenCalled();

    // The same logger is used when the request itself fails.
    const github = new MockGitHubClient({ pullsTouchingFilesError: new ExternalServiceError('GitHub returned an error') });
    const connected = createService({ getGitHub: async () => github });
    await expect(connected.service.getPriorPulls('ws-1', 'pr-1', logger)).rejects.toBeInstanceOf(ExternalServiceError);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('logs a failed GitHub request once, with the PR, and passes its error on', async () => {
    const error = new ExternalServiceError('GitHub returned an error');
    const github = new MockGitHubClient({ pullsTouchingFilesError: error });
    const { service } = createService({ getGitHub: async () => github });
    const logger = { error: vi.fn() };

    await expect(service.getPriorPulls('ws-1', 'pr-1', logger)).rejects.toBe(error);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]![0]).toEqual({ prId: 'pr-1', reason: 'GitHub returned an error' });
  });

  it("logs the cause of the GitHub client's error as it is", async () => {
    const summary = { name: 'HttpError', status: 401 };
    const error = new ExternalServiceError('GitHub returned an error');
    error.cause = summary;
    const github = new MockGitHubClient({ pullsTouchingFilesError: error });
    const { service } = createService({ getGitHub: async () => github });
    const logger = { error: vi.fn() };

    await expect(service.getPriorPulls('ws-1', 'pr-1', logger)).rejects.toBe(error);

    expect(logger.error.mock.calls[0]![0]).toEqual({ prId: 'pr-1', reason: 'GitHub returned an error', cause: summary });
    expect(logger.error.mock.calls[0]![0].cause).toBe(summary);
  });

  it.each<[string, Error]>([
    ['a plain error', new Error('it broke')],
    ['another error of the app', new AppError('some_error', 'it broke', 500)],
  ])('logs no cause of %s', async (_name, error) => {
    error.cause = { authorization: 'made-up-token' };
    const github = new MockGitHubClient({ pullsTouchingFilesError: error });
    const { service } = createService({ getGitHub: async () => github });
    const logger = { error: vi.fn() };

    await expect(service.getPriorPulls('ws-1', 'pr-1', logger)).rejects.toBe(error);

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0]![0]).toEqual({ prId: 'pr-1', reason: 'it broke' });
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('made-up-token');
  });

  it('answers an unknown PR with NotFoundError, without asking GitHub', async () => {
    const getGitHub = vi.fn();
    const { service } = createService({ pr: null, getGitHub });

    await expect(service.getPriorPulls('ws-1', 'pr-1', { error: vi.fn() })).rejects.toBeInstanceOf(NotFoundError);
    expect(getGitHub).not.toHaveBeenCalled();
  });
});
