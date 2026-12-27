/** The only tool that costs money: it starts one review, or joins the one that is already running. */
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ApiError, type ApiClient } from '../api-client.js';
import { PR_FIELD_DESCRIPTION, REPO_FIELD_DESCRIPTION } from '../constants.js';
import { findAgent, findPull, findRepo } from '../lookup.js';
import { buildRunAnswer, buildRunningAnswer } from '../run-answer.js';
import { runTool, ToolError } from '../tool-result.js';
import { waitForRun, type WaitTimes } from '../wait-for-run.js';

const DESCRIPTION =
  'Run one DevDigest reviewer agent on a pull request, wait for it, and return the verdict and findings. The findings have titles and lines only: get_findings with include_details gives explanations and fixes. It costs money and can take several minutes, so call it only when the user asks for a review. A disabled agent runs too, but only if the user names it. If it returns status running, call get_findings later instead of this tool.';

const JOINED_NOTE = 'Joined a review that was already running. It may not include the latest push.';
const STILL_RUNNING_NOTE = 'The review is still running. Call get_findings with this run id later.';
const MAYBE_STARTED_TEXT =
  "DevDigest gave no usable answer to the start request, so a review may have started. Check the PR's Agent runs tab in DevDigest before starting another one.";

const inputSchema = z.strictObject({
  repo: z.string().min(1).describe(REPO_FIELD_DESCRIPTION),
  pr: z.number().int().positive().describe(PR_FIELD_DESCRIPTION),
  agent: z.string().min(1).describe('Agent name or id from list_agents'),
});

export function registerRunAgentOnPr(server: McpServer, api: ApiClient, waitTimes: WaitTimes): void {
  server.registerTool(
    'run_agent_on_pr',
    {
      description: DESCRIPTION,
      inputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      _meta: { 'anthropic/requiresUserInteraction': true },
    },
    async (input, context) => {
      return runTool('run_agent_on_pr', async () => {
        const { signal } = context.mcpReq;

        // The pull request comes last: listing it syncs from GitHub, so a wrong agent fails fast.
        const agent = await findAgent(api, input.agent, signal);
        const repo = await findRepo(api, input.repo, signal);
        const pull = await findPull(api, repo, input.pr, signal);

        const activeRuns = await api.listActiveRuns(pull.id, signal);
        const runningRun = activeRuns.find((activeRun) => {
          return activeRun.agent_id === agent.id;
        });
        const runId = runningRun?.run_id ?? (await startRun(api, pull.id, agent.id, signal));
        const notes = runningRun ? [JOINED_NOTE] : [];

        const run = await waitForRun(api, runId, { ...waitTimes, signal });

        if (!run) {
          return buildRunningAnswer(runId, agent.name, [...notes, STILL_RUNNING_NOTE]);
        }

        return buildRunAnswer(run, { notes });
      });
    },
  );
}

/**
 * Sends the start request once. The signal ends it too, so the process can exit: the API may
 * still start the review, which is why a missing answer never counts as "nothing started".
 */
async function startRun(api: ApiClient, pullId: string, agentId: string, signal: AbortSignal): Promise<string> {
  // A call that was stopped during the lookups must not start a paid review.
  signal.throwIfAborted();

  try {
    const started = await api.startReview(pullId, agentId, signal);

    // The schema requires at least one run.
    return started.runs[0]!.run_id;
  } catch (error) {
    if (error instanceof ApiError && (error.kind === 'no_answer' || error.kind === 'failed')) {
      console.error(`run_agent_on_pr: a review may have started: ${error.message}`);

      throw new ToolError(MAYBE_STARTED_TEXT);
    }

    throw error;
  }
}
