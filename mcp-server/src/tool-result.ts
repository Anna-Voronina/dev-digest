/** What every tool answers with: compact JSON, or an error that says what to do next. */
import type { CallToolResult } from '@modelcontextprotocol/server';
import { ApiError, type ApiErrorKind } from './api-client.js';
import { SHORTENED_MARK } from './constants.js';

/** Its message goes to the model, so it holds only our own words and ids or names we chose to show. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolError';
  }
}

const API_ERROR_TEXTS: Record<ApiErrorKind, (apiUrl: string) => string> = {
  unreachable: (apiUrl) => {
    return `Can't reach the DevDigest API at ${apiUrl}. Start it with ./scripts/dev.sh, then try again.`;
  },
  no_answer: (apiUrl) => {
    return `The DevDigest API at ${apiUrl} didn't answer. Check that it's running (./scripts/dev.sh starts it), then try again.`;
  },
  rate_limited: () => {
    return "DevDigest's rate limit is reached. Wait a minute, then try again.";
  },
  not_found: () => {
    return "DevDigest didn't find it. It may have been removed there: check the values and try again.";
  },
  refused: () => {
    return 'DevDigest refused the request. Check the arguments and try again.';
  },
  failed: () => {
    return "DevDigest couldn't complete the request. Check the API's log, then try again.";
  },
};

const UNEXPECTED_ERROR_TEXT = "An unexpected error happened in the DevDigest MCP server. Check its log, then try again.";

/** Our own text for a failed request, without anything the API said. */
export function describeApiError(error: ApiError): string {
  return API_ERROR_TEXTS[error.kind](error.apiUrl);
}

export function buildErrorResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/** Runs a tool's work and turns its outcome into the answer the model reads. */
export async function runTool(toolName: string, work: () => Promise<object>): Promise<CallToolResult> {
  try {
    const answer = await work();

    return { content: [{ type: 'text', text: JSON.stringify(answer) }] };
  } catch (error) {
    if (error instanceof ToolError) {
      return buildErrorResult(error.message);
    }

    if (error instanceof ApiError) {
      console.error(`${toolName}: ${error.message}`);

      return buildErrorResult(describeApiError(error));
    }

    console.error(`${toolName}:`, error);

    return buildErrorResult(UNEXPECTED_ERROR_TEXT);
  }
}

/** Cuts by whole characters, so an emoji is never split in half, and marks what it cut. */
export function cutText(text: string, max: number): string {
  const characters = Array.from(text);

  if (characters.length <= max) {
    return text;
  }

  return `${characters.slice(0, max).join('')}${SHORTENED_MARK}`;
}

export function formatLines(startLine: number, endLine: number): string {
  return startLine === endLine ? `${startLine}` : `${startLine}-${endLine}`;
}
