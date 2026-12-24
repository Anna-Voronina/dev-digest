import { createHash } from 'node:crypto';
import type { FeatureModelChoice, InjectionCheck, LLMProvider } from '@devdigest/shared';
import { ExternalServiceError } from '../../platform/errors.js';
import {
  INJECTION_CACHE_MAX_ENTRIES,
  INJECTION_MAX_TOKENS,
  INJECTION_SCHEMA_NAME,
  INJECTION_TIMEOUT_MS,
} from './constants.js';
import { buildInjectionMessages, findHiddenCharacters, toInjectionCheck } from './injection-rules.js';
import type { FeatureModelReader, SkillLogger, SkillTextChecker } from './ports.js';
import { InjectionVerdict, type SkillText } from './types.js';

export interface InjectionCheckerDeps {
  featureModels: FeatureModelReader;
  /** A function, because the provider depends on a key that can change at runtime. */
  getLlm: (provider: FeatureModelChoice['provider']) => Promise<LLMProvider>;
}

/**
 * Decides whether a skill's text is safe to put in a prompt as instructions.
 * Code finds characters nobody can see; a model judges what the text asks for.
 * There is no list of forbidden phrases: it would catch one wording only.
 */
export class InjectionChecker implements SkillTextChecker {
  /**
   * Results by model and text. The text checked at preview isn't paid for again on save, and
   * repeating the check on a flagged text can't be used to wait for a luckier answer.
   */
  private resultCache = new Map<string, InjectionCheck>();
  /** Checks still running, so parallel requests for the same text share one answer. */
  private runningChecks = new Map<string, Promise<InjectionCheck>>();

  constructor(private deps: InjectionCheckerDeps) {}

  /** Throws when the model can't be reached or gives no usable answer; never returns `unchecked`. */
  async checkText(workspaceId: string, text: SkillText, logger: SkillLogger): Promise<InjectionCheck> {
    const hiddenCharacters = findHiddenCharacters(text);

    if (hiddenCharacters.length > 0) {
      return { status: 'flagged', findings: hiddenCharacters };
    }

    const choice = await this.deps.featureModels.resolve(workspaceId, 'skill_injection');
    const cacheKey = buildCacheKey(choice, text);
    const cachedCheck = this.resultCache.get(cacheKey);

    if (cachedCheck) {
      return cachedCheck;
    }

    const runningCheck = this.runningChecks.get(cacheKey);

    if (runningCheck) {
      return runningCheck;
    }

    const newCheck = this.runCheck(cacheKey, choice, text, logger);
    this.runningChecks.set(cacheKey, newCheck);

    return newCheck;
  }

  private async runCheck(
    cacheKey: string,
    choice: FeatureModelChoice,
    text: SkillText,
    logger: SkillLogger,
  ): Promise<InjectionCheck> {
    try {
      const check = await this.askModel(choice, text, logger);
      this.saveToCache(cacheKey, check);

      return check;
    } finally {
      this.runningChecks.delete(cacheKey);
    }
  }

  private async askModel(
    { provider, model }: FeatureModelChoice,
    text: SkillText,
    logger: SkillLogger,
  ): Promise<InjectionCheck> {
    // Outside the try: a missing API key keeps its own error, which says what to configure.
    const llm = await this.deps.getLlm(provider);

    try {
      const result = await llm.completeStructured({
        model,
        schema: InjectionVerdict,
        schemaName: INJECTION_SCHEMA_NAME,
        messages: buildInjectionMessages(text),
        temperature: 0,
        maxTokens: INJECTION_MAX_TOKENS,
        timeoutMs: INJECTION_TIMEOUT_MS,
        maxRetries: 0,
      });
      const check = toInjectionCheck(result.data, text);
      logger.info(
        {
          provider,
          model,
          status: check.status,
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          costUsd: result.costUsd,
        },
        'skill injection check done',
      );

      return check;
    } catch (error) {
      // Provider errors can quote the API key or the whole answer, so the details stay in the log.
      logger.warn({ provider, model, err: error }, 'skill injection check failed');

      throw new ExternalServiceError(
        `The skill could not be checked: ${provider}/${model} didn't return a usable answer. Try again, or pick another model in Settings → Feature Models.`,
      );
    }
  }

  private saveToCache(cacheKey: string, check: InjectionCheck): void {
    const [oldestKey] = this.resultCache.keys();

    if (oldestKey !== undefined && this.resultCache.size >= INJECTION_CACHE_MAX_ENTRIES) {
      this.resultCache.delete(oldestKey);
    }

    this.resultCache.set(cacheKey, check);
  }
}

function buildCacheKey({ provider, model }: FeatureModelChoice, text: SkillText): string {
  const content = JSON.stringify([provider, model, text.name, text.description, text.body]);

  return createHash('sha256').update(content).digest('hex');
}
