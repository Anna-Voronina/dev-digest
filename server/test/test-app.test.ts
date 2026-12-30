import { createServer, type AddressInfo } from 'node:net';
import { describe, it, expect, onTestFinished, vi } from 'vitest';
import type { SecretKey } from '@devdigest/shared';
import {
  MockGitClient,
  MockLLMProvider,
  MockRemoteFileFetcher,
  MockSecretsProvider,
} from '../src/adapters/mocks.js';
import { createDb } from '../src/db/client.js';
import { buildTestApp, UNREACHABLE_DATABASE_URL } from './helpers/app.js';

const KEYS: SecretKey[] = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'GITHUB_TOKEN'];
const PROVIDERS = ['openai', 'anthropic', 'openrouter'] as const;

/** A stand-in for the developer's database: it counts connections and drops them. */
async function startFakeDatabase(): Promise<{ url: string; countConnections: () => number }> {
  let connections = 0;

  const server = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  onTestFinished(() => {
    server.close();
  });

  const { port } = server.address() as AddressInfo;

  return {
    url: `postgres://dev:dev@127.0.0.1:${port}/devdigest`,
    countConnections: () => {
      return connections;
    },
  };
}

describe('buildTestApp', () => {
  it('never connects to the database of the environment without its own db', async () => {
    const database = await startFakeDatabase();
    vi.stubEnv('DATABASE_URL', database.url);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    const app = await buildTestApp();
    onTestFinished(async () => {
      await app.close();
    });

    expect(app.container.config.databaseUrl).toBe(UNREACHABLE_DATABASE_URL);
    expect(database.countConnections()).toBe(0);

    // The count does see a client that connects, so zero above means something.
    const { sql } = createDb(database.url, { max: 1 });
    // Not awaited: on Linux the driver retries a dropped connection forever.
    const query = sql`select 1`.catch(() => null);
    await vi.waitFor(() => {
      expect(database.countConnections()).toBeGreaterThan(0);
    });
    await sql.end({ timeout: 0 });
    await query;
  });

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

  it('gives git and remote files that reach no clone folder and no network', async () => {
    const app = await buildTestApp();
    onTestFinished(async () => {
      await app.close();
    });
    const { git, remoteFiles } = app.container;

    expect(git).toBeInstanceOf(MockGitClient);
    expect(remoteFiles).toBeInstanceOf(MockRemoteFileFetcher);
    // No diff, so a review falls back to the PR's saved patches.
    expect((await git.diff({ owner: 'acme', name: 'app' }, 'main', 'head')).files).toEqual([]);
    await expect(remoteFiles.fetchFile('https://example.com/skill.md')).rejects.toThrow(
      'MockRemoteFileFetcher has no file for https://example.com/skill.md',
    );
  });

  it('keeps the git and remote files that a test passes', async () => {
    const git = new MockGitClient();
    const remoteFiles = new MockRemoteFileFetcher();
    const app = await buildTestApp({ overrides: { git, remoteFiles } });
    onTestFinished(async () => {
      await app.close();
    });

    expect(app.container.git).toBe(git);
    expect(app.container.remoteFiles).toBe(remoteFiles);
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
