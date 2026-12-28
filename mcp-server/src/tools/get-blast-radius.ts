/** What a PR may affect, read from DevDigest's saved index. It starts no review and calls no model. */
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import { buildBlastAnswer } from '../blast-answer.js';
import { PR_FIELD_DESCRIPTION, REPO_FIELD_DESCRIPTION } from '../constants.js';
import { findPull, findRepo } from '../lookup.js';
import { runTool } from '../tool-result.js';

const DESCRIPTION =
  "Show what a pull request may affect: who calls the symbols in its changed files, and the endpoints and cron jobs they lead to. Endpoints and cron jobs are a file-level estimate, so a listed one may never run the changed code, and some may be missing. Some callers may be missing too, such as those that import through a path alias or call through an interface. Call it before reviewing a PR, or when the user asks what a change can break. Callers are file:line at the indexed commit. Free: it reads DevDigest's saved index and calls no model.";

const inputSchema = z.strictObject({
  repo: z.string().min(1).describe(REPO_FIELD_DESCRIPTION),
  pr: z.number().int().positive().describe(PR_FIELD_DESCRIPTION),
});

export function registerGetBlastRadius(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'get_blast_radius',
    {
      description: DESCRIPTION,
      inputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ repo: repoName, pr: prNumber }, context) => {
      return runTool('get_blast_radius', async () => {
        const { signal } = context.mcpReq;

        const repo = await findRepo(api, repoName, signal);
        const pull = await findPull(api, repo, prNumber, signal);

        // The PR list saves no files, so the map of a PR nobody opened would be empty.
        await api.loadPull(pull.id, signal);
        const blast = await api.getBlastRadius(pull.id, signal);

        return buildBlastAnswer({ repoName: repo.full_name, prNumber, blast });
      });
    },
  );
}
