import type {
  FeatureModelChoice,
  GitHubClient,
  LLMProvider,
  PrIntentRecord,
  PrIntentState,
} from '@devdigest/shared';
import { estimateTokens } from '@devdigest/reviewer-core';
import { ExternalServiceError, NotFoundError } from '../../platform/errors.js';
import { calculatePrVersionHash } from '../../platform/pr-version-hash.js';
import { withTimeout } from '../../platform/resilience.js';
import {
  INTENT_SCHEMA_NAME,
  MODEL_CALL_TIMEOUT_MS,
  MODEL_MAX_RETRIES,
  MODEL_MAX_TOKENS,
  MODEL_TOTAL_TIMEOUT_MS,
  REFRESH_TIMEOUT_MS,
  SOURCE_READ_TIMEOUT_MS,
} from './constants.js';
import {
  buildIntentMessages,
  buildReferenceKey,
  describeError,
  limitConfidence,
  parseReferences,
  toIntent,
  toIntentRecord,
  type IntentModelInput,
} from './helpers.js';
import type {
  FeatureModelReader,
  IntentLogger,
  IntentStore,
  PrRefreshStore,
  TicketReader,
} from './ports.js';
import {
  IntentAnswer,
  type IntentPr,
  type ParsedReference,
  type SavedIntent,
  type SourceRead,
} from './types.js';

export interface IntentServiceDeps {
  store: IntentStore;
  prRefreshes: PrRefreshStore;
  featureModels: FeatureModelReader;
  /** Functions, because both clients depend on keys that can change at runtime. */
  getGitHub: () => Promise<GitHubClient>;
  getLlm: (provider: FeatureModelChoice['provider']) => Promise<LLMProvider>;
  /** Null when no tracker is connected. A function, for the same reason as above. */
  getIssueTracker: () => Promise<TicketReader | null>;
}

/** What a preparation for a review ends with. */
type Preparation =
  | { intent: PrIntentRecord; reason: null }
  | { intent: null; reason: string };

/**
 * The PR intent: why a PR was opened and what is in and out of its scope. It
 * refreshes the PR, reads what the PR points at and asks a model. One instance
 * serves the API and the review runs, so they share running calls.
 */
export class IntentService {
  /** Preparations for reviews that are still running, by PR. */
  private preparations = new Map<string, Promise<Preparation>>();
  /** Model calls that are still running, by PR. */
  private generations = new Map<string, { inputHash: string; promise: Promise<PrIntentRecord> }>();
  /** How many generations have started, so that each one has a higher number than those before it. */
  private startedCount = 0;
  /** The number of the newest generation that saved its intent, by PR. */
  private savedGenerations = new Map<string, number>();

  constructor(private deps: IntentServiceDeps) {}

  async getState(workspaceId: string, prId: string): Promise<PrIntentState> {
    const pr = await this.requirePr(workspaceId, prId);
    const saved = await this.deps.store.findIntent(workspaceId, prId);
    const key = buildPrKey(workspaceId, prId);

    return {
      intent: saved ? toIntentRecord(saved) : null,
      is_outdated: saved ? saved.inputHash !== calculatePrVersionHash(pr) : false,
      is_generating: this.preparations.has(key) || this.generations.has(key),
    };
  }

  /** Generate the intent also when the saved one is current. */
  async regenerate(
    workspaceId: string,
    prId: string,
    logger: IntentLogger,
  ): Promise<PrIntentState> {
    const found = await this.requirePr(workspaceId, prId);
    await this.refreshPr(workspaceId, found, logger);
    const pr = await this.requirePr(workspaceId, prId);
    await this.generate(workspaceId, pr, calculatePrVersionHash(pr), new Map(), logger);

    return this.getState(workspaceId, prId);
  }

  /** For a review. Never rejects: null means "review without intent". */
  async ensureIntent(
    workspaceId: string,
    prId: string,
    logger: IntentLogger,
  ): Promise<PrIntentRecord | null> {
    const key = buildPrKey(workspaceId, prId);
    let preparation = this.preparations.get(key);

    if (preparation) {
      logger.info('Waiting for the intent another review is preparing');
    } else {
      preparation = this.prepareIntent(workspaceId, prId, logger)
        .catch((error: unknown): Preparation => {
          return { intent: null, reason: describeError(error) };
        })
        .finally(() => {
          this.preparations.delete(key);
        });
      this.preparations.set(key, preparation);
    }

    const { intent, reason } = await preparation;

    if (!intent) {
      logger.info(`Review runs without intent: ${reason}`);
    }

    return intent;
  }

  private async prepareIntent(
    workspaceId: string,
    prId: string,
    logger: IntentLogger,
  ): Promise<Preparation> {
    const found = await this.requirePr(workspaceId, prId);
    await this.refreshPr(workspaceId, found, logger);

    const pr = await this.requirePr(workspaceId, prId);
    const inputHash = calculatePrVersionHash(pr);
    const saved = await this.deps.store.findIntent(workspaceId, prId);
    const current = saved && saved.inputHash === inputHash ? saved : null;
    let retried = new Map<string, SourceRead>();

    if (current) {
      const retryable = findRetryable(pr, current);

      if (retryable.length > 0) {
        retried = await this.readReferences(pr, retryable);
        const readableCount = [...retried.values()].filter((read) => {
          return 'text' in read;
        }).length;
        logger.info(`Retried ${retryable.length} missing source(s): ${readableCount} readable`);

        if (readableCount === 0) {
          return useSavedIntent(current, logger);
        }
      } else {
        return useSavedIntent(current, logger);
      }
    }

    try {
      const intent = await this.generate(workspaceId, pr, inputHash, retried, logger);

      return { intent, reason: null };
    } catch (error) {
      if (!current) {
        throw error;
      }

      logger.info(
        `Intent could not be generated again (${describeError(error)}), using the saved one`,
      );

      return { intent: toIntentRecord(current), reason: null };
    }
  }

  private async requirePr(workspaceId: string, prId: string): Promise<IntentPr> {
    const pr = await this.deps.store.findPr(workspaceId, prId);

    if (!pr) {
      throw new NotFoundError('Pull request not found');
    }

    return pr;
  }

  /** Save the PR as it is on GitHub now. Without GitHub the saved data is used. */
  private async refreshPr(workspaceId: string, pr: IntentPr, logger: IntentLogger): Promise<void> {
    const fetchDetail = async () => {
      const github = await this.deps.getGitHub();

      return github.getPullRequest({ owner: pr.repo.owner, name: pr.repo.name }, pr.number);
    };

    try {
      // Only the GitHub call is limited: a save must not still be running after we moved on.
      const detail = await withTimeout(fetchDetail(), REFRESH_TIMEOUT_MS);
      await this.deps.prRefreshes.saveRefresh(workspaceId, pr.id, detail);
      logger.info('PR refreshed from GitHub');
    } catch (error) {
      logger.info(`PR refresh skipped (${describeError(error)}), using saved data`);
    }
  }

  /** Read references in parallel, all within one time limit. Never rejects. */
  private async readReferences(
    pr: IntentPr,
    references: ParsedReference[],
  ): Promise<Map<string, SourceRead>> {
    const entries = await Promise.all(
      references.map(async (reference): Promise<[string, SourceRead]> => {
        let read: SourceRead;

        try {
          read = await withTimeout(this.readReference(pr, reference), SOURCE_READ_TIMEOUT_MS);
        } catch {
          read = { reason: 'unavailable' };
        }

        return [buildReferenceKey(reference), read];
      }),
    );

    return new Map(entries);
  }

  private async readReference(pr: IntentPr, reference: ParsedReference): Promise<SourceRead> {
    if (reference.kind === 'ticket') {
      return this.readTicket(reference.target);
    }

    const github = await this.deps.getGitHub();
    const repo = { owner: pr.repo.owner, name: pr.repo.name };

    if (reference.kind === 'issue') {
      const issue = await github.getIssue(repo, Number(reference.target));

      return { text: `Title: ${issue.title}\nState: ${issue.state}\n\n${issue.body ?? ''}` };
    }

    const text = await github.readTextFile(repo, reference.target, pr.headSha);

    return text === null ? { reason: 'unavailable' } : { text };
  }

  private async readTicket(ticketId: string): Promise<SourceRead> {
    const tracker = await this.deps.getIssueTracker();

    if (!tracker) {
      return { reason: 'not_connected' };
    }

    const ticket = await tracker.getTicket(ticketId);

    if (!ticket) {
      return { reason: 'unavailable' };
    }

    return {
      text: `Title: ${ticket.title}\nState: ${ticket.state ?? 'unknown'}\n\n${ticket.description ?? ''}`,
    };
  }

  /** One model call per PR version: a second request for the same version joins it. */
  private generate(
    workspaceId: string,
    pr: IntentPr,
    inputHash: string,
    retried: Map<string, SourceRead>,
    logger: IntentLogger,
  ): Promise<PrIntentRecord> {
    const key = buildPrKey(workspaceId, pr.id);
    const running = this.generations.get(key);

    if (running?.inputHash === inputHash) {
      logger.info('Waiting for the intent already being generated');

      return running.promise;
    }

    const promise: Promise<PrIntentRecord> = this.runGeneration(
      workspaceId,
      pr,
      inputHash,
      retried,
      logger,
    ).finally(() => {
      if (this.generations.get(key)?.promise === promise) {
        this.generations.delete(key);
      }
    });
    this.generations.set(key, { inputHash, promise });

    return promise;
  }

  private async runGeneration(
    workspaceId: string,
    pr: IntentPr,
    inputHash: string,
    retried: Map<string, SourceRead>,
    logger: IntentLogger,
  ): Promise<PrIntentRecord> {
    this.startedCount += 1;
    const generationNumber = this.startedCount;

    const choice = await this.deps.featureModels.resolve(workspaceId, 'review_intent');
    // Before any source is read: a missing API key keeps its own error and costs nothing.
    const llm = await this.deps.getLlm(choice.provider);

    const references = parseReferences(pr);
    const unread = references.filter((reference) => {
      return reference.reason === null && !retried.has(buildReferenceKey(reference));
    });
    const reads = new Map([...retried, ...(await this.readReferences(pr, unread))]);
    const input = buildIntentMessages(pr, references, reads);
    logger.info(`Intent sources: ${describeSources(input)}`);

    const answer = await this.askModel(llm, choice, input, logger);
    const intent = toIntent(answer.data);

    if (!intent.summary) {
      throw new ExternalServiceError(
        `The model ${choice.provider}/${choice.model} returned an empty intent. Try again, or pick another model in Settings → Feature Models.`,
      );
    }

    const saved: SavedIntent = {
      ...intent,
      pr_id: pr.id,
      confidence: limitConfidence(answer.data.confidence, input.sources, intent.in_scope),
      sources: input.sources,
      provider: choice.provider,
      model: choice.model,
      generated_at: new Date().toISOString(),
      inputHash,
    };
    await this.saveUnlessNewer(workspaceId, saved, generationNumber, logger);

    const cost = answer.costUsd == null ? 'unknown' : `$${answer.costUsd.toFixed(6)}`;
    logger.result(
      `Intent call done: ${answer.tokensIn} in / ${answer.tokensOut} out tokens, cost ${cost}, confidence ${saved.confidence}`,
    );

    return toIntentRecord(saved);
  }

  /** A slow generation must not replace the intent of one that started after it. */
  private async saveUnlessNewer(
    workspaceId: string,
    intent: SavedIntent,
    generationNumber: number,
    logger: IntentLogger,
  ): Promise<void> {
    const key = buildPrKey(workspaceId, intent.pr_id);
    const newestSavedNumber = this.savedGenerations.get(key) ?? 0;

    if (newestSavedNumber > generationNumber) {
      logger.info('A newer intent is already saved, so this one is not');

      return;
    }

    // Set before the save, so that an older generation can't get in between.
    this.savedGenerations.set(key, generationNumber);
    await this.deps.store.saveIntent(workspaceId, intent);
  }

  private async askModel(
    llm: LLMProvider,
    { provider, model }: FeatureModelChoice,
    input: IntentModelInput,
    logger: IntentLogger,
  ) {
    const sizes = input.parts.map((part) => {
      return `${part.name} ~${estimateTokens(part.text)}`;
    });
    const total = input.messages.reduce((sum, message) => {
      return sum + estimateTokens(message.content);
    }, 0);
    logger.tool(`Intent call → ${provider}/${model}, ~${total} tokens: ${sizes.join(', ')}`);

    try {
      return await withTimeout(
        llm.completeStructured({
          model,
          schema: IntentAnswer,
          schemaName: INTENT_SCHEMA_NAME,
          messages: input.messages,
          temperature: 0,
          maxTokens: MODEL_MAX_TOKENS,
          timeoutMs: MODEL_CALL_TIMEOUT_MS,
          maxRetries: MODEL_MAX_RETRIES,
        }),
        MODEL_TOTAL_TIMEOUT_MS,
      );
    } catch (error) {
      // Provider errors can quote the API key or the whole answer, so neither is passed on.
      throw new ExternalServiceError(
        `The model ${provider}/${model} didn't return a usable answer (${describeError(error)}). Try again, or pick another model in Settings → Feature Models.`,
      );
    }
  }
}

function buildPrKey(workspaceId: string, prId: string): string {
  return `${workspaceId}:${prId}`;
}

/** The sources worth another try: those that may have become readable since. */
function findRetryable(pr: IntentPr, saved: SavedIntent): ParsedReference[] {
  const missingKeys = new Set(
    saved.sources
      .filter((source) => {
        return source.reason === 'unavailable' || source.reason === 'not_connected';
      })
      .map(buildReferenceKey),
  );

  if (missingKeys.size === 0) {
    return [];
  }

  return parseReferences(pr).filter((reference) => {
    return reference.reason === null && missingKeys.has(buildReferenceKey(reference));
  });
}

function useSavedIntent(saved: SavedIntent, logger: IntentLogger): Preparation {
  logger.info(`Using saved intent (confidence ${saved.confidence})`);

  return { intent: toIntentRecord(saved), reason: null };
}

/** Each source with its status, and its size or why it is missing. */
function describeSources({ sources, sizes }: IntentModelInput): string {
  return sources
    .map((source) => {
      const detail = source.reason ?? `${sizes.get(buildReferenceKey(source)) ?? 0} chars`;

      return `${source.label} ${source.status} (${detail})`;
    })
    .join('; ');
}
