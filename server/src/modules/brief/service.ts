import type {
  BlastRadiusResponse,
  FeatureModelChoice,
  GitHubClient,
  LLMProvider,
  PrBriefState,
} from '@devdigest/shared';
import { ExternalServiceError, NotFoundError } from '../../platform/errors.js';
import { calculatePrVersionHash } from '../../platform/pr-version-hash.js';
import { TimeoutError, withTimeout } from '../../platform/resilience.js';
import { classifyFile, describeError } from '../_shared/helpers.js';
import { parseReferences } from '../_shared/references/helpers.js';
import { checkAnswer } from './answer/helpers.js';
import {
  BRIEF_SCHEMA_NAME,
  ISSUE_TIMEOUT_MS,
  MAX_INPUT_TOKENS,
  MODEL_MAX_TOKENS,
  MODEL_TIMEOUT_MS,
  PROVIDER_TIMEOUT_MS,
  REFRESH_TIMEOUT_MS,
} from './constants.js';
import { isProviderUnreached, readPatchLines } from './helpers.js';
import { buildBriefInput } from './input/helpers.js';
import type {
  BlastReader,
  BriefLogger,
  BriefStore,
  DocumentsReader,
  FeatureModelReader,
  IntentReader,
  PrRefreshStore,
} from './ports.js';
import {
  BriefAnswer,
  type BriefFacts,
  type BriefInputResult,
  type BriefPr,
  type CallerFile,
  type SavedBrief,
} from './types.js';

export interface BriefServiceDeps {
  store: BriefStore;
  prRefreshes: PrRefreshStore;
  featureModels: FeatureModelReader;
  intents: IntentReader;
  blast: BlastReader;
  documents: DocumentsReader;
  /** Functions, because both clients depend on keys that can change at runtime. */
  getGitHub: () => Promise<Pick<GitHubClient, 'getPullRequest' | 'getIssue'>>;
  getLlm: (provider: FeatureModelChoice['provider']) => Promise<LLMProvider>;
}

/** One model call, running or ended, with the PR version it is for. */
interface Generation {
  inputHash: string;
  isRunning: boolean;
  promise: Promise<void>;
}

/** The map as the brief uses it: with every caller line, and the commit they belong to. */
type BriefMap = NonNullable<BriefFacts['map']> & { indexedSha: string | null };

/** The reasons with which the index gives no map at all. */
const NO_MAP_REASONS: BlastRadiusResponse['reason'][] = ['flag_off', 'no_data', 'index_failed'];

/**
 * The PR brief: what a PR does and why, its risks, and which lines to read first. It
 * refreshes the PR, collects saved facts and asks a model once. The running calls are
 * held here, so one instance serves both routes.
 */
export class BriefService {
  /** How many generate requests are running, by PR. */
  private requests = new Map<string, number>();
  /** The model calls of a PR, kept while one of its requests is running. */
  private generations = new Map<string, Generation[]>();
  /** GitHub refreshes that are still running, by PR. */
  private refreshes = new Map<string, Promise<void>>();
  /** How many generations have started, so that each one has a higher number than those before it. */
  private startedCount = 0;
  /** The number of the newest generation that saved its brief, by PR. */
  private savedGenerations = new Map<string, number>();

  constructor(private deps: BriefServiceDeps) {}

  /** The saved brief. Never calls GitHub or a model. */
  async getState(workspaceId: string, prId: string): Promise<PrBriefState> {
    // Read before the database: a brief saved between two reads must not be missed.
    const isGenerating = this.requests.has(buildPrKey(workspaceId, prId));
    const pr = await this.requirePr(workspaceId, prId);
    const saved = await this.deps.store.findBrief(workspaceId, prId);

    if (!saved) {
      return { brief: null, is_outdated: false, is_generating: isGenerating };
    }

    const { input_hash: inputHash, ...brief } = saved;

    return {
      brief,
      is_outdated: inputHash !== calculatePrVersionHash(pr),
      is_generating: isGenerating,
    };
  }

  /**
   * Refresh the PR and generate its brief. A request for a version that is already being
   * generated waits for that call, and gets its brief or its error.
   */
  async generate(workspaceId: string, prId: string, logger: BriefLogger): Promise<PrBriefState> {
    const key = buildPrKey(workspaceId, prId);
    const endedBefore = new Set(
      this.generations.get(key)?.filter((generation) => {
        return !generation.isRunning;
      }),
    );
    this.requests.set(key, (this.requests.get(key) ?? 0) + 1);

    try {
      const found = await this.requirePr(workspaceId, prId);
      await this.refreshPr(workspaceId, found, logger);
      const pr = await this.requirePr(workspaceId, prId);
      const inputHash = calculatePrVersionHash(pr);
      // One that ran when this request arrived or started since, also if it has ended.
      const shared = [...(this.generations.get(key) ?? [])].reverse().find((generation) => {
        return generation.inputHash === inputHash && !endedBefore.has(generation);
      });

      await (shared ?? this.startGeneration(workspaceId, pr, inputHash, logger)).promise;
    } finally {
      this.endRequest(key);
    }

    return this.getState(workspaceId, prId);
  }

  private endRequest(key: string): void {
    const remaining = (this.requests.get(key) ?? 1) - 1;

    if (remaining > 0) {
      this.requests.set(key, remaining);

      return;
    }

    this.requests.delete(key);
    this.generations.delete(key);
  }

  private async requirePr(workspaceId: string, prId: string): Promise<BriefPr> {
    const pr = await this.deps.store.findPr(workspaceId, prId);

    if (!pr) {
      throw new NotFoundError('Pull request not found');
    }

    return pr;
  }

  /** Save the PR as it is on GitHub now, or join a refresh that is running. Never rejects. */
  private refreshPr(workspaceId: string, pr: BriefPr, logger: BriefLogger): Promise<void> {
    const key = buildPrKey(workspaceId, pr.id);
    let refresh = this.refreshes.get(key);

    if (!refresh) {
      refresh = this.saveFromGitHub(workspaceId, pr, logger).finally(() => {
        this.refreshes.delete(key);
      });
      this.refreshes.set(key, refresh);
    }

    return refresh;
  }

  private async saveFromGitHub(
    workspaceId: string,
    pr: BriefPr,
    logger: BriefLogger,
  ): Promise<void> {
    const fetchDetail = async () => {
      const github = await this.deps.getGitHub();

      return github.getPullRequest({ owner: pr.repo.owner, name: pr.repo.name }, pr.number);
    };

    try {
      // Only the GitHub call is limited: a save must not still be running after we moved on.
      const detail = await withTimeout(fetchDetail(), REFRESH_TIMEOUT_MS);
      await this.deps.prRefreshes.saveRefresh(workspaceId, pr.id, detail);
    } catch (error) {
      logger.info(
        { prId: pr.id, reason: describeError(error) },
        'brief: PR refresh skipped, using saved data',
      );
    }
  }

  /** Registered before the first `await`, so that no other request gets in between. */
  private startGeneration(
    workspaceId: string,
    pr: BriefPr,
    inputHash: string,
    logger: BriefLogger,
  ): Generation {
    const key = buildPrKey(workspaceId, pr.id);
    this.startedCount += 1;
    const generationNumber = this.startedCount;
    const generation: Generation = {
      inputHash,
      isRunning: true,
      promise: this.runGeneration(workspaceId, pr, inputHash, generationNumber, logger).finally(
        () => {
          generation.isRunning = false;
        },
      ),
    };
    this.generations.set(key, [...(this.generations.get(key) ?? []), generation]);

    return generation;
  }

  private async runGeneration(
    workspaceId: string,
    pr: BriefPr,
    inputHash: string,
    generationNumber: number,
    logger: BriefLogger,
  ): Promise<void> {
    const choice = await this.deps.featureModels.resolve(workspaceId, 'risk_brief');
    // Before any fact is read: a missing API key keeps its own error and costs nothing.
    const llm = await this.deps.getLlm(choice.provider);

    const [intent, map, documents, issue] = await Promise.all([
      this.readIntent(workspaceId, pr.id, logger),
      this.readMap(workspaceId, pr.id, logger),
      this.readDocuments(workspaceId, pr, logger),
      this.readIssue(pr, logger),
    ]);
    const files = pr.files.map((file) => {
      return { ...file, ...readPatchLines(file.patch) };
    });
    const input = buildBriefInput({
      title: pr.title,
      body: pr.body,
      intent,
      map,
      files: files.map(({ path, patch, additions, deletions, changedRanges }) => {
        return {
          path,
          role: classifyFile(path),
          additions,
          deletions,
          ranges: changedRanges,
          isDiffMissing: patch === null && additions + deletions > 0,
        };
      }),
      filesCount: pr.filesCount,
      issue,
      documents,
    });
    logCall(choice, input, pr.id, logger);

    try {
      const answer = await this.askModel(llm, choice, input);
      const checked = checkAnswer(answer.data, {
        prFiles: files,
        callerLines: map?.callers ?? [],
      });

      if (!checked) {
        throw buildModelError(choice, 'gave no usable answer');
      }

      // Providers report 0 tokens when they got no usage data.
      const hasUsage = answer.tokensIn > 0 || answer.tokensOut > 0;
      const brief: SavedBrief = {
        summary: checked.summary,
        risks: checked.risks,
        review_focus: checked.review_focus,
        risks_named: checked.risksNamed,
        review_focus_named: checked.reviewFocusNamed,
        gaps: input.gaps,
        map_files: checked.mapFiles,
        head_sha: pr.headSha,
        indexed_sha: map?.indexedSha ?? null,
        provider: choice.provider,
        model: choice.model,
        tokens_in: hasUsage ? answer.tokensIn : null,
        tokens_out: hasUsage ? answer.tokensOut : null,
        cost_usd: hasUsage ? answer.costUsd : null,
        generated_at: new Date().toISOString(),
        input_hash: inputHash,
      };
      await this.saveUnlessNewer(workspaceId, pr.id, brief, generationNumber, logger);

      const tokens = `${brief.tokens_in ?? 'unknown'} in / ${brief.tokens_out ?? 'unknown'} out`;
      const cost = brief.cost_usd === null ? 'unknown' : `$${brief.cost_usd.toFixed(6)}`;
      logger.info(
        {
          prId: pr.id,
          tokensIn: brief.tokens_in,
          tokensOut: brief.tokens_out,
          costUsd: brief.cost_usd,
          removedRisks: checked.removedRisks,
          removedFocusItems: checked.removedFocusItems,
          correctedLines: checked.correctedLines,
        },
        `brief: call done, ${tokens} tokens, cost ${cost}, removed ${checked.removedRisks} risk(s) and ${checked.removedFocusItems} item(s), corrected ${checked.correctedLines} line(s)`,
      );
    } catch (error) {
      const reason = describeError(error);
      logger.warn({ prId: pr.id, reason }, `brief: call failed: ${reason}`);
      throw error;
    }
  }

  private async askModel(llm: LLMProvider, choice: FeatureModelChoice, input: BriefInputResult) {
    try {
      return await withTimeout(
        llm.completeStructured({
          model: choice.model,
          schema: BriefAnswer,
          schemaName: BRIEF_SCHEMA_NAME,
          messages: input.messages,
          temperature: 0,
          maxTokens: MODEL_MAX_TOKENS,
          timeoutMs: PROVIDER_TIMEOUT_MS,
          // A wrong answer is never asked for again.
          maxRetries: 0,
        }),
        MODEL_TIMEOUT_MS,
      );
    } catch (error) {
      // Provider errors can quote the API key or the whole answer, so neither is passed on.
      throw explainModelFailure(choice, error);
    }
  }

  /** A slow generation must not replace the brief of one that started after it. */
  private async saveUnlessNewer(
    workspaceId: string,
    prId: string,
    brief: SavedBrief,
    generationNumber: number,
    logger: BriefLogger,
  ): Promise<void> {
    const key = buildPrKey(workspaceId, prId);

    if ((this.savedGenerations.get(key) ?? 0) > generationNumber) {
      logger.info({ prId }, 'brief: a newer brief is already saved, so this one is not');

      return;
    }

    // Set before the save, so that an older generation can't get in between.
    this.savedGenerations.set(key, generationNumber);
    await this.deps.store.saveBrief(workspaceId, prId, brief);
  }

  /** The saved intent; null also when it can't be read. */
  private async readIntent(
    workspaceId: string,
    prId: string,
    logger: BriefLogger,
  ): Promise<BriefFacts['intent']> {
    try {
      const { intent, is_outdated: isOutdated } = await this.deps.intents.getState(
        workspaceId,
        prId,
      );

      return intent
        ? {
            summary: intent.summary,
            inScope: intent.in_scope,
            outOfScope: intent.out_of_scope,
            confidence: intent.confidence,
            isOutdated,
          }
        : null;
    } catch (error) {
      logger.info({ prId, reason: describeError(error) }, 'brief: the intent could not be read');

      return null;
    }
  }

  /** The Blast Radius map; null when there is none or it can't be read. */
  private async readMap(
    workspaceId: string,
    prId: string,
    logger: BriefLogger,
  ): Promise<BriefMap | null> {
    try {
      const map = await this.deps.blast.getBlastRadius(workspaceId, prId, logger);

      if (NO_MAP_REASONS.includes(map.reason)) {
        return null;
      }

      const { files_total: total, files_saved: saved, files_not_indexed: notIndexed } =
        map.coverage;

      return {
        summary: map.summary,
        isIncomplete: map.degraded || total > saved || notIndexed > 0,
        callers: collectCallerFiles(map),
        indexedSha: map.indexed_sha,
      };
    } catch (error) {
      logger.info({ prId, reason: describeError(error) }, 'brief: the map could not be read');

      return null;
    }
  }

  private async readDocuments(
    workspaceId: string,
    pr: BriefPr,
    logger: BriefLogger,
  ): Promise<BriefFacts['documents']> {
    try {
      const { sent, skipped } = await this.deps.documents.loadEnabledAgentsDocuments(workspaceId, {
        id: pr.repo.id,
        clonePath: pr.repo.clonePath,
      });

      return {
        sent: sent.map(({ path, text }) => {
          return { path, text };
        }),
        skipped,
      };
    } catch (error) {
      logger.info(
        { prId: pr.id, reason: describeError(error) },
        'brief: the documents could not be read',
      );

      return null;
    }
  }

  /**
   * The issue of the PR's own repository that the description mentions first, closing
   * words first. No other one is tried when it can't be loaded.
   */
  private async readIssue(pr: BriefPr, logger: BriefLogger): Promise<BriefFacts['issue']> {
    const reference = parseReferences(pr).find(({ kind, reason }) => {
      return kind === 'issue' && reason !== 'other_repo';
    });

    if (!reference) {
      return null;
    }

    const fetchIssue = async () => {
      const github = await this.deps.getGitHub();

      return github.getIssue(
        { owner: pr.repo.owner, name: pr.repo.name },
        Number(reference.target),
      );
    };

    try {
      const issue = await withTimeout(fetchIssue(), ISSUE_TIMEOUT_MS);
      const text = `Title: ${issue.title}\nState: ${issue.state}\n\n${issue.body ?? ''}`;

      return { label: reference.label, text };
    } catch (error) {
      logger.info(
        { prId: pr.id, reason: describeError(error) },
        'brief: the linked issue could not be loaded',
      );

      return { label: reference.label, text: null };
    }
  }
}

function buildPrKey(workspaceId: string, prId: string): string {
  return `${workspaceId}:${prId}`;
}

/** The map's caller files in its order, each with all its lines. */
function collectCallerFiles(map: BlastRadiusResponse): CallerFile[] {
  const linesByPath = new Map<string, Set<number>>();

  for (const impact of map.downstream) {
    for (const caller of impact.callers) {
      const lines = linesByPath.get(caller.file) ?? new Set<number>();

      lines.add(caller.line);
      linesByPath.set(caller.file, lines);
    }
  }

  return [...linesByPath].map(([path, lines]) => {
    return {
      path,
      lines: [...lines].sort((first, second) => {
        return first - second;
      }),
    };
  });
}

/** The line before the model call: names and sizes of the parts, never their text. */
function logCall(
  { provider, model }: FeatureModelChoice,
  { parts, totalTokens }: BriefInputResult,
  prId: string,
  logger: BriefLogger,
): void {
  const sizes = parts
    .map(({ name, tokens }) => {
      return `${name} ~${tokens}`;
    })
    .join(', ');

  logger.info(
    { prId, provider, model, parts, totalTokens, limit: MAX_INPUT_TOKENS },
    `brief: calling ${provider}/${model}, ~${totalTokens} of ${MAX_INPUT_TOKENS} tokens: ${sizes}`,
  );
}

/** Our own error for a model call that failed, with why it failed. */
function explainModelFailure(choice: FeatureModelChoice, error: unknown): ExternalServiceError {
  if (error instanceof TimeoutError) {
    return buildModelError(choice, `took longer than ${MODEL_TIMEOUT_MS / 1000} seconds`);
  }

  const status = (error as { status?: unknown } | null)?.status;

  if (typeof status === 'number') {
    return buildModelError(choice, `failed: the provider answered with status ${status}`);
  }

  if (isProviderUnreached(error)) {
    // Another model wouldn't help without a connection, so this one has its own advice.
    return new ExternalServiceError(
      `The model ${choice.provider}/${choice.model} couldn't be reached. Check your internet connection and try again.`,
    );
  }

  return buildModelError(choice, 'gave no usable answer');
}

function buildModelError(
  { provider, model }: FeatureModelChoice,
  failure: string,
): ExternalServiceError {
  return new ExternalServiceError(
    `The model ${provider}/${model} ${failure}. Try again, or pick another model in Settings → Feature Models.`,
  );
}
