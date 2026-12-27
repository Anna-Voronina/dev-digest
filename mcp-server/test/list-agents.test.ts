import { describe, expect, it } from 'vitest';
import { startFakeApi } from './helpers/api.js';
import { connectClient } from './helpers/client.js';
import { buildAgent } from './helpers/fixtures.js';

async function listAgents(agents: unknown[]) {
  const api = await startFakeApi();
  api.on('GET /agents', { json: agents });
  const { call } = await connectClient(api.url);

  return { api, outcome: await call('list_agents') };
}

describe('list_agents', () => {
  it("returns every agent in the API's order with five fields, and never a system prompt", async () => {
    const names = ['Zulu', 'Alpha', 'Mike', 'Echo', 'Bravo'];
    const agents = names.map((name, index) => {
      return buildAgent({ id: `agent-${index}`, name, enabled: index !== 1 });
    });

    const { api, outcome } = await listAgents(agents);

    expect(outcome.answer).toEqual({
      agents: names.map((name, index) => {
        return {
          id: `agent-${index}`,
          name,
          description: 'Finds security problems.',
          model: 'gpt-4.1',
          enabled: index !== 1,
        };
      }),
    });
    expect(outcome.text).toBe(JSON.stringify(outcome.answer));
    expect(outcome.text).not.toContain('system_prompt');
    expect(outcome.text).not.toContain('SYSTEM-PROMPT-TEXT');
    expect(api.listCalls()).toEqual(['GET /agents']);
  });

  it('cuts a description after 200 whole characters and marks it', async () => {
    const exact = `${'a'.repeat(199)}😀`;

    const { outcome } = await listAgents([
      buildAgent({ description: `${exact}tail` }),
      buildAgent({ id: 'agent-2', description: exact }),
    ]);

    expect(outcome.answer.agents[0].description).toBe(`${exact}… [shortened]`);
    expect(outcome.answer.agents[1].description).toBe(exact);
  });

  it('says to create an agent when there is none', async () => {
    const { outcome } = await listAgents([]);

    expect(outcome.isError).toBe(false);
    expect(outcome.answer.agents).toEqual([]);
    expect(outcome.answer.note).toMatch(/create one in DevDigest/i);
  });
});
