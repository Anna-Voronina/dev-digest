import { McpServer } from '@modelcontextprotocol/server';
import type { ApiClient } from './api-client.js';
import {
  RUN_POLL_INTERVAL_MS,
  RUN_WAIT_LIMIT_MS,
  SERVER_INSTRUCTIONS,
  SERVER_NAME,
  SERVER_TITLE,
  SERVER_VERSION,
} from './constants.js';
import { registerGetBlastRadius } from './tools/get-blast-radius.js';
import { registerGetConventions } from './tools/get-conventions.js';
import { registerGetFindings } from './tools/get-findings.js';
import { registerListAgents } from './tools/list-agents.js';
import { registerRunAgentOnPr } from './tools/run-agent-on-pr.js';
import type { WaitTimes } from './wait-for-run.js';

export interface ServerDeps {
  api: ApiClient;
  /** How `run_agent_on_pr` waits. Tests pass short times. */
  waitTimes?: WaitTimes;
}

/** Sends no request, so the server starts even when the API is down. */
export function createServer({
  api,
  waitTimes = { intervalMs: RUN_POLL_INTERVAL_MS, limitMs: RUN_WAIT_LIMIT_MS },
}: ServerDeps): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  registerListAgents(server, api);
  registerRunAgentOnPr(server, api, waitTimes);
  registerGetFindings(server, api);
  registerGetConventions(server, api);
  registerGetBlastRadius(server, api);

  return server;
}
