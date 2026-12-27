import type { McpServer } from '@modelcontextprotocol/server';
import type { ApiClient } from '../api-client.js';
import { AGENT_DESCRIPTION_MAX } from '../constants.js';
import { cutText, runTool } from '../tool-result.js';

const DESCRIPTION =
  "List the reviewer agents configured in DevDigest. Call it to get the agent name or id that run_agent_on_pr needs. These aren't Claude Code's own agents. Doesn't return system prompts.";

export function registerListAgents(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'list_agents',
    {
      description: DESCRIPTION,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (context) => {
      return runTool('list_agents', async () => {
        const agents = await api.listAgents(context.mcpReq.signal);

        return {
          agents: agents.map((agent) => {
            return {
              id: agent.id,
              name: agent.name,
              description: cutText(agent.description, AGENT_DESCRIPTION_MAX),
              model: agent.model,
              enabled: agent.enabled,
            };
          }),
          ...(agents.length === 0 ? { note: 'There are no agents yet. Create one in DevDigest.' } : {}),
        };
      });
    },
  );
}
