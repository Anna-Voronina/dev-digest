import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ApiClient } from '../api-client.js';
import type { ConventionsOverview } from '../api-schemas.js';
import { CONVENTIONS_MAX, REPO_FIELD_DESCRIPTION } from '../constants.js';
import { findRepo } from '../lookup.js';
import { formatLines, runTool } from '../tool-result.js';

const DESCRIPTION =
  "Get the coding conventions the user accepted for a repository in DevDigest, each with a file and lines that show it. Read it before writing or reviewing code in that repository. Lines are from the scan that found the rule, so they may be out of date. Doesn't start a scan.";

const inputSchema = z.strictObject({
  repo: z.string().min(1).describe(REPO_FIELD_DESCRIPTION),
});

export function registerGetConventions(server: McpServer, api: ApiClient): void {
  server.registerTool(
    'get_conventions',
    {
      description: DESCRIPTION,
      inputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input, context) => {
      return runTool('get_conventions', async () => {
        const repo = await findRepo(api, input.repo, context.mcpReq.signal);
        const overview = await api.getConventions(repo.id, context.mcpReq.signal);

        return buildConventionsAnswer(repo.full_name, overview);
      });
    },
  );
}

function buildConventionsAnswer(repoName: string, overview: ConventionsOverview) {
  const accepted = overview.candidates.filter((candidate) => {
    return candidate.status === 'accepted';
  });
  const pendingCount = overview.candidates.filter((candidate) => {
    return candidate.status === 'pending';
  }).length;
  const note = buildNote(overview, accepted.length, pendingCount);

  return {
    repo: repoName,
    conventions: accepted.slice(0, CONVENTIONS_MAX).map((convention) => {
      return {
        rule: convention.rule,
        category: convention.category,
        file: convention.evidence_path,
        lines: formatLines(convention.evidence_start_line, convention.evidence_end_line),
      };
    }),
    pending: pendingCount,
    ...(note ? { note } : {}),
  };
}

function buildNote(overview: ConventionsOverview, acceptedCount: number, pendingCount: number): string | undefined {
  if (acceptedCount > CONVENTIONS_MAX) {
    return `Showing ${CONVENTIONS_MAX} of ${acceptedCount} accepted conventions.`;
  }

  if (acceptedCount > 0) {
    return undefined;
  }

  if (overview.candidates.length > 0 && pendingCount === 0) {
    return 'Every convention found in this repository was rejected.';
  }

  if (overview.candidates.length > 0) {
    return `No conventions are accepted yet. Pending: ${pendingCount}. Decide on them on the repository's Conventions page in DevDigest.`;
  }

  if (!overview.last_scan) {
    return "This repository was never scanned. Open its Conventions page in DevDigest and scan it.";
  }

  return 'The last scan found no conventions.';
}
