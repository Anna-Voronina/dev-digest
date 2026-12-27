/** An MCP client connected to the real server in memory. */
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { onTestFinished, vi } from 'vitest';
import { ApiClient } from '../../src/api-client.js';
import { createServer } from '../../src/server.js';
import type { WaitTimes } from '../../src/wait-for-run.js';

export interface ToolOutcome {
  isError: boolean;
  text: string;
  /** The parsed answer. Empty for an error. */
  answer: Record<string, any>;
}

export async function connectClient(apiUrl: string, waitTimes: WaitTimes = { intervalMs: 5, limitMs: 3_000 }) {
  // The server logs failures on purpose. Keep them out of the test output.
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const server = createServer({ api: new ApiClient(apiUrl), waitTimes });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await server.connect(serverTransport);
  await client.connect(clientTransport);

  onTestFinished(async () => {
    await client.close();
    await server.close();
    log.mockRestore();
  });

  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { type: string; text: string }[];
    const text = content[0]!.text;
    const isError = result.isError === true;

    return { isError, text, answer: isError ? {} : JSON.parse(text) };
  };

  return { client, call, log };
}
