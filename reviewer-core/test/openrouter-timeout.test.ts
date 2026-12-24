import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { OpenRouterProvider } from '../src/llm/openrouter.js';

/** `timeoutMs` limits the whole attempt. Uses a local server, never the network. */

const TIMEOUT_MS = 200;

let server: Server | undefined;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

async function startProvider(listener: RequestListener): Promise<{ provider: OpenRouterProvider; countRequests: () => number }> {
  let requestCount = 0;
  const startedServer = createServer((request, response) => {
    requestCount += 1;
    listener(request, response);
  });
  server = startedServer;
  await new Promise<void>((resolve) => {
    startedServer.listen(0, '127.0.0.1', resolve);
  });
  const { port } = startedServer.address() as AddressInfo;

  return {
    provider: new OpenRouterProvider('test-key', { baseURL: `http://127.0.0.1:${port}` }),
    countRequests: () => {
      return requestCount;
    },
  };
}

function ask(provider: OpenRouterProvider) {
  return provider.completeStructured({
    model: 'any',
    schema: z.object({ ok: z.boolean() }),
    schemaName: 'Answer',
    messages: [{ role: 'user', content: 'hi' }],
    maxRetries: 0,
    timeoutMs: TIMEOUT_MS,
  });
}

describe('OpenRouterProvider timeoutMs', () => {
  it('gives up on a silent server and doesn\'t send the request again', async () => {
    const { provider, countRequests } = await startProvider(() => {});

    await expect(ask(provider)).rejects.toThrow();
    // Longer than the SDK's first retry delay (at most 0.5 s).
    await new Promise((resolve) => {
      setTimeout(resolve, 700);
    });

    expect(countRequests()).toBe(1);
  });

  it('also stops a response that starts but never ends', async () => {
    const { provider } = await startProvider((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write('{"choices":');
    });
    const startedAt = performance.now();

    await expect(ask(provider)).rejects.toThrow();
    expect(performance.now() - startedAt).toBeLessThan(TIMEOUT_MS * 10);
  });

  it('still resends a request the provider refused', async () => {
    let isFirst = true;
    const { provider, countRequests } = await startProvider((_request, response) => {
      if (isFirst) {
        isFirst = false;
        response.writeHead(429, { 'retry-after-ms': '1' });
        response.end();

        return;
      }

      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
    });

    await expect(ask(provider)).resolves.toMatchObject({ data: { ok: true } });
    expect(countRequests()).toBe(2);
  });
});
