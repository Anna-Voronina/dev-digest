/** Reads one review by its run id, or lists the reviews of a PR. It never waits, and it starts nothing. */
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { ApiError, type ApiClient } from '../api-client.js';
import { SEVERITIES, type RunResult, type SeverityType } from '../api-schemas.js';
import { PR_FIELD_DESCRIPTION, REPO_FIELD_DESCRIPTION } from '../constants.js';
import { findPull, findRepo } from '../lookup.js';
import { buildReviewList } from '../review-list.js';
import { buildRunAnswer, buildRunningAnswer } from '../run-answer.js';
import { runTool, ToolError } from '../tool-result.js';

const DESCRIPTION =
  "Get the results of DevDigest pull request reviews that were already started. With repo and pr: each agent's latest review, with its run id, verdict, counts and findings. With run_id: only that review, and include_details adds explanations and suggested fixes. Free: it never starts a review. Leaves out findings the user dismissed.";

const TRY_AGAIN_NOTE = 'The review is still running. Try again in 30 seconds or more.';
const UNKNOWN_RUN_TEXT =
  'DevDigest has no run with that id. Use the run_id that run_agent_on_pr returned, or call get_findings with repo and pr to list the run ids.';
const TWO_FORMS_TEXT =
  'Call get_findings in one of two forms: with run_id for one review, or with both repo and pr for the reviews of a pull request. Not both forms together.';
const ONE_REVIEW_ONLY_TEXT =
  'include_details and offset work only with run_id. Call get_findings with repo and pr alone to get the run ids, then with the run_id of one review.';

/** Every field is optional, because the tool checks which form was used. */
const inputSchema = z.strictObject({
  repo: z.string().min(1).optional().describe(REPO_FIELD_DESCRIPTION),
  pr: z.number().int().positive().optional().describe(PR_FIELD_DESCRIPTION),
  // The run id goes into a URL, so it has to be a uuid.
  run_id: z
    .uuid('Use the run_id that run_agent_on_pr returned: it is a uuid.')
    .optional()
    .describe('Run id of one review. Leave out repo and pr'),
  min_severity: z.enum(SEVERITIES).optional().describe('Leave out less severe findings'),
  include_details: z.boolean().default(false).describe('Only with run_id: add explanations and suggested fixes'),
  offset: z.number().int().min(0).default(0).describe('Only with run_id: how many findings to skip'),
});

export function registerGetFindings(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'get_findings',
    {
      description: DESCRIPTION,
      inputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input, context) => {
      return runTool('get_findings', async () => {
        const { run_id: runId, repo: repoName, pr: prNumber } = input;
        const { signal } = context.mcpReq;

        if (runId !== undefined && repoName === undefined && prNumber === undefined) {
          return readRunAnswer(api, runId, {
            minSeverity: input.min_severity,
            includeDetails: input.include_details,
            offset: input.offset,
            signal,
          });
        }

        if (runId === undefined && repoName !== undefined && prNumber !== undefined) {
          // Ignoring them would look as if there were no explanations or no more findings.
          if (input.include_details || input.offset > 0) {
            throw new ToolError(ONE_REVIEW_ONLY_TEXT);
          }

          return readReviewList(api, { repoName, prNumber, minSeverity: input.min_severity, signal });
        }

        throw new ToolError(TWO_FORMS_TEXT);
      });
    },
  );
}

interface RunAnswerRequest {
  minSeverity: SeverityType | undefined;
  includeDetails: boolean;
  offset: number;
  signal: AbortSignal;
}

async function readRunAnswer(api: ApiClient, runId: string, { signal, ...options }: RunAnswerRequest) {
  const run = await readRun(api, runId, signal);

  if (run.status === 'running') {
    return buildRunningAnswer(run.run_id, run.agent_name, [TRY_AGAIN_NOTE]);
  }

  return buildRunAnswer(run, options);
}

interface ReviewListRequest {
  repoName: string;
  prNumber: number;
  minSeverity: SeverityType | undefined;
  signal: AbortSignal;
}

async function readReviewList(api: ApiClient, { repoName, prNumber, minSeverity, signal }: ReviewListRequest) {
  const repo = await findRepo(api, repoName, signal);
  const pull = await findPull(api, repo, prNumber, signal);

  // The runs are read first: a run that finishes in between is then still listed.
  const runs = await api.listRuns(pull.id, signal);
  const reviews = await api.listReviews(pull.id, signal);

  return buildReviewList({ repoName: repo.full_name, prNumber, prStatus: pull.status, runs, reviews, minSeverity });
}

async function readRun(api: ApiClient, runId: string, signal: AbortSignal): Promise<RunResult> {
  try {
    return await api.getRun(runId, signal);
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'not_found') {
      throw new ToolError(UNKNOWN_RUN_TEXT);
    }

    throw error;
  }
}
