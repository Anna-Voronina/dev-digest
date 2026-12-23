import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import type { Db } from '../../src/db/client.js';
import { loadConfig, type AppConfig } from '../../src/platform/config.js';
import type { ContainerOverrides } from '../../src/platform/container.js';
import { MockLLMProvider, MockSecretsProvider } from '../../src/adapters/mocks.js';
import { INJECTION_SCHEMA_NAME } from '../../src/modules/skills/constants.js';

type ModelOverrides = Required<NonNullable<ContainerOverrides['llm']>>;

/** What the default models answer to the skill injection check, so a saved skill can be switched on. */
export const CLEAN_INJECTION_VERDICT = { verdict: 'clean', findings: [] };

export interface TestAppOptions {
  /** Extra environment variables for the config, e.g. `{ REPO_INTEL_ENABLED: 'true' }`. */
  env?: Record<string, string>;
  db?: Db;
  /** Adapters this test checks. Model providers it leaves out stay mocks. */
  overrides?: ContainerOverrides;
}

/** The config for tests: the current environment with `NODE_ENV=test` and the given variables. */
export function createTestConfig(env: Record<string, string> = {}): AppConfig {
  return loadConfig({ ...process.env, NODE_ENV: 'test', ...env } as NodeJS.ProcessEnv);
}

/** A mock model for every provider. Each one answers the injection check as clean. */
export function createDefaultModels(): ModelOverrides {
  const createModel = () => {
    return new MockLLMProvider('openai', {
      structuredBySchema: { [INJECTION_SCHEMA_NAME]: CLEAN_INJECTION_VERDICT },
    });
  };

  return { openai: createModel(), anthropic: createModel(), openrouter: createModel() };
}

/**
 * Build the app for a test. A test never reaches a real model or the developer's
 * keys: the key store starts empty instead of reading `~/.devdigest/secrets.json`,
 * and every model provider is a mock unless the test passes its own.
 */
export async function buildTestApp(options: TestAppOptions = {}): Promise<FastifyInstance> {
  const overrides = options.overrides ?? {};

  return buildApp({
    config: createTestConfig(options.env),
    db: options.db,
    overrides: {
      ...overrides,
      secrets: overrides.secrets ?? new MockSecretsProvider(),
      llm: { ...createDefaultModels(), ...overrides.llm },
    },
  });
}
