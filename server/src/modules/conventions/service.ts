import type {
  ConventionCandidate,
  ConventionsOverview,
  FeatureModelChoice,
  LLMProvider,
  UpdateConventionInput,
} from '@devdigest/shared';
import {
  AppError,
  BadRequestError,
  ExternalServiceError,
  NotFoundError,
} from '../../platform/errors.js';
import {
  CONFIG_FILE_MAX_CHARS,
  CONFIG_FILE_MAX_COUNT,
  CONFIG_FILE_NAMES,
  EXTRACTION_MAX_TOKENS,
  EXTRACTION_SCHEMA_NAME,
  EXTRACTION_TIMEOUT_MS,
  SAMPLE_FILE_COUNT,
  SOURCE_FILE_MAX_CHARS,
} from './constants.js';
import {
  buildExtractionMessages,
  listConfigFolders,
  pickStableCommit,
  removeDuplicates,
  toSafeCommitSha,
  truncateAtLineEnd,
  verifyCandidate,
} from './helpers.js';
import type {
  CloneFileReader,
  ConventionStore,
  FeatureModelReader,
  HeadCommitReader,
  SamplePathReader,
  ScanLogger,
} from './ports.js';
import {
  ExtractedConventions,
  type ConventionRepo,
  type ExtractedConvention,
  type RepoFile,
  type VerifiedConvention,
} from './types.js';

export interface ConventionsServiceDeps {
  store: ConventionStore;
  samplePaths: SamplePathReader;
  readCloneFile: CloneFileReader;
  readHeadCommit: HeadCommitReader;
  featureModels: FeatureModelReader;
  /** A function, because the provider depends on a key that can change at runtime. */
  getLlm: (provider: FeatureModelChoice['provider']) => Promise<LLMProvider>;
}

/**
 * Conventions: house rules a model finds in a repo's code. The model only
 * suggests; the code here checks that every suggestion's evidence is really in
 * the repo, and the user decides which ones to keep.
 */
export class ConventionsService {
  /** Repos being scanned by this process, so a second click can't pay for a second model call. */
  private scanningRepoIds = new Set<string>();

  constructor(private deps: ConventionsServiceDeps) {}

  async listConventions(workspaceId: string, repoId: string): Promise<ConventionsOverview> {
    const overview = await this.deps.store.getOverview(workspaceId, repoId);

    if (!overview) {
      throw new NotFoundError('Repo not found');
    }

    return overview;
  }

  /** Accept, reject or reword one convention. */
  async updateConvention(
    workspaceId: string,
    conventionId: string,
    patch: UpdateConventionInput,
  ): Promise<ConventionCandidate> {
    const convention = await this.deps.store.updateConvention(workspaceId, conventionId, patch);

    if (!convention) {
      throw new NotFoundError('Convention not found');
    }

    return convention;
  }

  /**
   * Scan the repo with one model call and replace its pending candidates. When
   * anything fails, the existing candidates stay as they are.
   */
  async extractConventions(
    workspaceId: string,
    repoId: string,
    logger: ScanLogger,
  ): Promise<ConventionsOverview> {
    const repo = await this.deps.store.findRepo(workspaceId, repoId);

    if (!repo) {
      throw new NotFoundError('Repo not found');
    }

    if (this.scanningRepoIds.has(repoId)) {
      throw new AppError('scan_running', 'This repo is already being scanned.', 409);
    }

    this.scanningRepoIds.add(repoId);

    try {
      await this.scanRepo(workspaceId, repo, logger);

      return await this.listConventions(workspaceId, repoId);
    } finally {
      this.scanningRepoIds.delete(repoId);
    }
  }

  private async scanRepo(workspaceId: string, repo: ConventionRepo, logger: ScanLogger): Promise<void> {
    const { clonePath } = repo;

    if (!clonePath) {
      throw new BadRequestError('This repo is not cloned yet. Wait for the clone to finish, then try again.');
    }

    // HEAD is read before and after the files: a re-analyze in between moves it, and the
    // lines would then belong to another commit than the one saved for the GitHub link.
    const commitBefore = await this.readCommitSha(repo, logger);
    const sourceFiles = await this.readSourceFiles(repo.id, clonePath);
    const configFiles = await this.readConfigFiles(clonePath, sourceFiles);
    // Without a first commit there is nothing to confirm, so git isn't asked again.
    const commitAfter = commitBefore === null ? null : await this.readCommitSha(repo, logger);
    const commitSha = pickStableCommit(commitBefore, commitAfter);

    if (commitBefore !== null && commitAfter !== null && commitBefore !== commitAfter) {
      logger.warn(
        { repoId: repo.id, before: commitBefore, after: commitAfter },
        'conventions scan: HEAD moved while reading files; no GitHub links',
      );
    }

    const decidedRules = await this.listDecidedRules(workspaceId, repo.id);

    const extracted = await this.askModel(
      workspaceId,
      { repoId: repo.id, sourceFiles, configFiles, decidedRules },
      logger,
    );

    const verified = verifyAll(extracted, [...configFiles, ...sourceFiles]);
    const savedCount = await this.deps.store.saveScan(workspaceId, repo.id, {
      selectNew: (decided) => {
        return removeDuplicates(verified, decided);
      },
      commitSha,
      sampleCount: sourceFiles.length,
      scannedAt: new Date(),
    });

    logger.info(
      {
        repoId: repo.id,
        returned: extracted.length,
        withoutEvidence: extracted.length - verified.length,
        repeatedOrOverLimit: verified.length - savedCount,
        saved: savedCount,
      },
      'conventions scan saved',
    );
  }

  /** The commit the files are read from, for GitHub links. A scan works without it. */
  private async readCommitSha(repo: ConventionRepo, logger: ScanLogger): Promise<string | null> {
    try {
      const commitSha = toSafeCommitSha(await this.deps.readHeadCommit(repo));

      if (!commitSha) {
        logger.warn({ repoId: repo.id }, 'conventions scan: HEAD is not a commit id; no GitHub links');
      }

      return commitSha;
    } catch (error) {
      logger.warn({ repoId: repo.id, err: error }, 'conventions scan: could not read HEAD; no GitHub links');

      return null;
    }
  }

  private async readSourceFiles(repoId: string, clonePath: string): Promise<RepoFile[]> {
    const paths = await this.deps.samplePaths.getConventionSamples(repoId, SAMPLE_FILE_COUNT);

    if (paths.length === 0) {
      throw new BadRequestError(
        'There are no indexed files to scan. The repo may still be indexing, or it has no JavaScript or TypeScript code.',
      );
    }

    const files = await this.readFiles(clonePath, paths, SOURCE_FILE_MAX_CHARS);

    if (files.length === 0) {
      throw new BadRequestError('The indexed files could not be read from the clone. Re-sync the repo, then try again.');
    }

    return files;
  }

  /** Lint, format and TypeScript configs near the sampled files. Finding none is fine. */
  private async readConfigFiles(clonePath: string, sourceFiles: RepoFile[]): Promise<RepoFile[]> {
    const samplePaths = sourceFiles.map((file) => {
      return file.path;
    });
    const configFiles: RepoFile[] = [];

    for (const folder of listConfigFolders(samplePaths)) {
      const paths = CONFIG_FILE_NAMES.map((name) => {
        return folder === '' ? name : `${folder}/${name}`;
      });
      configFiles.push(...(await this.readFiles(clonePath, paths, CONFIG_FILE_MAX_CHARS)));

      if (configFiles.length >= CONFIG_FILE_MAX_COUNT) {
        break;
      }
    }

    return configFiles.slice(0, CONFIG_FILE_MAX_COUNT);
  }

  /**
   * The files that exist, can be read and aren't blank, in the given order. Each
   * is cut here, so evidence is checked against exactly what the model was sent.
   */
  private async readFiles(clonePath: string, paths: string[], maxChars: number): Promise<RepoFile[]> {
    const files = await Promise.all(
      paths.map(async (path) => {
        const text = await this.deps.readCloneFile(clonePath, path);

        return { path, text: truncateAtLineEnd(text ?? '', maxChars) };
      }),
    );

    return files.filter((file) => {
      return file.text.trim().length > 0;
    });
  }

  private async listDecidedRules(workspaceId: string, repoId: string): Promise<string[]> {
    const { candidates } = await this.listConventions(workspaceId, repoId);

    return candidates
      .filter((candidate) => {
        return candidate.status !== 'pending';
      })
      .map((candidate) => {
        return candidate.rule;
      });
  }

  private async askModel(
    workspaceId: string,
    input: {
      repoId: string;
      sourceFiles: RepoFile[];
      configFiles: RepoFile[];
      decidedRules: string[];
    },
    logger: ScanLogger,
  ): Promise<ExtractedConvention[]> {
    const { provider, model } = await this.deps.featureModels.resolve(workspaceId, 'conventions');
    // Outside the try: a missing API key keeps its own error, which says what to configure.
    const llm = await this.deps.getLlm(provider);
    const details = {
      repoId: input.repoId,
      provider,
      model,
      sourceFiles: input.sourceFiles.length,
      configFiles: input.configFiles.length,
    };

    try {
      const result = await llm.completeStructured({
        model,
        schema: ExtractedConventions,
        schemaName: EXTRACTION_SCHEMA_NAME,
        messages: buildExtractionMessages({
          configFiles: input.configFiles,
          sourceFiles: input.sourceFiles,
          decidedRules: input.decidedRules,
        }),
        maxTokens: EXTRACTION_MAX_TOKENS,
        timeoutMs: EXTRACTION_TIMEOUT_MS,
        // One paid call per scan: an answer that doesn't match the schema isn't sent back for fixing.
        maxRetries: 0,
      });
      logger.info(
        { ...details, tokensIn: result.tokensIn, tokensOut: result.tokensOut, costUsd: result.costUsd },
        'conventions model call done',
      );

      return result.data.conventions;
    } catch (error) {
      // Provider errors can quote the API key or the whole answer, so the details stay in the log.
      logger.warn({ ...details, err: error }, 'conventions model call failed');

      throw new ExternalServiceError(
        `The model ${provider}/${model} didn't return a usable answer. Nothing was changed. Try again, or pick another model in Settings → Feature Models.`,
      );
    }
  }
}

function verifyAll(extracted: ExtractedConvention[], files: RepoFile[]): VerifiedConvention[] {
  const textByPath = new Map(
    files.map((file) => {
      return [file.path, file.text];
    }),
  );

  return extracted.flatMap((candidate) => {
    return verifyCandidate(candidate, textByPath) ?? [];
  });
}
