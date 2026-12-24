import { describe, it, expect } from 'vitest';
import type { SecretKey } from '@devdigest/shared';
import { MockLLMProvider, MockSecretsProvider } from '../src/adapters/mocks.js';
import { buildTestApp } from './helpers/app.js';

const KEYS: SecretKey[] = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'GITHUB_TOKEN'];
const PROVIDERS = ['openai', 'anthropic', 'openrouter'] as const;

describe('buildTestApp', () => {
  it('starts with no keys, whatever the developer has saved', async () => {
    const app = await buildTestApp();

    for (const key of KEYS) {
      expect(await app.container.secrets.get(key)).toBeUndefined();
    }

    await app.close();
  });

  it('answers every model provider with a mock', async () => {
    const app = await buildTestApp();

    for (const provider of PROVIDERS) {
      expect(await app.container.llm(provider)).toBeInstanceOf(MockLLMProvider);
    }

    await app.close();
  });

  it('keeps the adapters a test passes and mocks the rest', async () => {
    const openai = new MockLLMProvider('openai');
    const secrets = new MockSecretsProvider({ OPENROUTER_API_KEY: 'sk-test' });
    const app = await buildTestApp({ overrides: { secrets, llm: { openai } } });

    expect(await app.container.llm('openai')).toBe(openai);
    expect(await app.container.llm('openrouter')).not.toBe(openai);
    expect(await app.container.secrets.get('OPENROUTER_API_KEY')).toBe('sk-test');

    await app.close();
  });
});
