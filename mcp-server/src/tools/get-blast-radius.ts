/** A placeholder: visible, so the name is known, but it sends no request. */
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { PR_FIELD_DESCRIPTION, REPO_FIELD_DESCRIPTION } from '../constants.js';
import { buildErrorResult } from '../tool-result.js';

const DESCRIPTION = "Not available yet. Will show which code a pull request affects. Don't call it.";

const inputSchema = z.strictObject({
  repo: z.string().min(1).describe(REPO_FIELD_DESCRIPTION),
  pr: z.number().int().positive().describe(PR_FIELD_DESCRIPTION),
});

export function registerGetBlastRadius(server: McpServer): void {
  server.registerTool(
    'get_blast_radius',
    {
      description: DESCRIPTION,
      inputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      return buildErrorResult("get_blast_radius isn't available yet. Continue without it.");
    },
  );
}
