/** The real process: `tsx src/index.ts`, spoken to over stdin and stdout. */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { getStoppedApiUrl, startFakeApi } from './helpers/api.js';
import { buildRun, RUN_ID, RUN_ROUTE, serveDefaults } from './helpers/fixtures.js';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const PROCESS_TIMEOUT = { timeout: 15_000, interval: 20 };

/** The address is always set, so no test can reach the default one. */
function startProcess(apiUrl: string) {
  const child = spawn('node_modules/.bin/tsx', ['src/index.ts'], {
    cwd: PACKAGE_DIR,
    env: { PATH: process.env.PATH, DEVDIGEST_API_URL: apiUrl },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const exit = new Promise<number | null>((resolve) => {
    child.on('close', resolve);
  });

  onTestFinished(async () => {
    child.kill();
    await exit;
  });

  const send = (message: object) => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  };

  /** Throws when stdout has a line that isn't JSON. */
  const readMessages = () => {
    return stdout
      .split('\n')
      .slice(0, -1)
      .map((line) => {
        return JSON.parse(line);
      });
  };

  const waitForResponse = async (id: number) => {
    return vi.waitFor(() => {
      const response = readMessages().find((message) => {
        return message.id === id;
      });
      expect(response, stderr).toBeDefined();

      return response;
    }, PROCESS_TIMEOUT);
  };

  const connect = async () => {
    send({
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } },
    });
    await waitForResponse(1);
    send({ method: 'notifications/initialized' });
  };

  return {
    child,
    exit,
    send,
    connect,
    waitForResponse,
    readMessages,
    readOutput: () => {
      return { stdout, stderr };
    },
  };
}

describe('the server process', () => {
  it('writes only MCP messages to stdout, also when a call fails, and ends when the client closes', async () => {
    const apiUrl = await getStoppedApiUrl();
    const server = startProcess(apiUrl);
    await server.connect();

    server.send({ id: 2, method: 'tools/call', params: { name: 'list_agents', arguments: {} } });
    const response = await server.waitForResponse(2);
    server.child.stdin.end();
    const code = await server.exit;

    expect(response.result.isError).toBe(true);
    expect(response.result.content[0].text).toContain(apiUrl);
    expect(response.result.content[0].text).toContain('./scripts/dev.sh');
    expect(code).toBe(0);
    expect(server.readOutput().stderr).toContain('list_agents');

    for (const message of server.readMessages()) {
      expect(message.jsonrpc).toBe('2.0');
    }

    expect(server.readOutput().stdout.endsWith('\n')).toBe(true);
  }, 30_000);

  it('ends when the client closes during a wait', async () => {
    const api = await startFakeApi();
    serveDefaults(api);
    api.on(RUN_ROUTE, { json: buildRun({ status: 'running', review: null }) });
    const server = startProcess(api.url);
    await server.connect();

    server.send({
      id: 2,
      method: 'tools/call',
      params: { name: 'run_agent_on_pr', arguments: { repo: 'acme/web', pr: 42, agent: 'Security Reviewer' } },
    });
    await vi.waitFor(() => {
      expect(api.listCalls()).toContain(`GET /runs/${RUN_ID}`);
    }, PROCESS_TIMEOUT);
    server.child.stdin.end();
    const code = await server.exit;

    expect(code).toBe(0);

    for (const message of server.readMessages()) {
      expect(message.jsonrpc).toBe('2.0');
    }
  }, 30_000);

  it.each(['not-a-url', 'ftp://127.0.0.1/api', 'http://user:password@127.0.0.1:9'])(
    'exits with 1 and an empty stdout for the address %s',
    async (address) => {
      const server = startProcess(address);

      const code = await server.exit;

      expect(code).toBe(1);
      expect(server.readOutput().stdout).toBe('');
      expect(server.readOutput().stderr).toContain('DEVDIGEST_API_URL');
    },
    30_000,
  );
});
