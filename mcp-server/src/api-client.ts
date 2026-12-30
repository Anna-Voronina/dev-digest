/** The only file that sends requests to the DevDigest API. */
import type { z } from 'zod';
import {
  activeRunsSchema,
  agentsSchema,
  blastRadiusSchema,
  conventionsSchema,
  pullDetailSchema,
  pullRunsSchema,
  pullsSchema,
  reposSchema,
  reviewsSchema,
  runResultSchema,
  startedReviewSchema,
  type ActiveRun,
  type Agent,
  type BlastRadius,
  type ConventionsOverview,
  type Pull,
  type PullRun,
  type Repo,
  type Review,
  type RunResult,
  type StartedReview,
} from './api-schemas.js';
import { LOGGED_BODY_MAX, PULLS_TIMEOUT_MS, READ_TIMEOUT_MS, START_REVIEW_TIMEOUT_MS } from './constants.js';

export type ApiErrorKind =
  | 'unreachable'
  | 'no_answer'
  | 'rate_limited'
  | 'not_found'
  | 'refused'
  | 'failed';

/** `message` is for the log only: it can quote the API's own error text. */
export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    readonly apiUrl: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Failures that happen before a connection exists, so nothing was sent. */
const NOT_CONNECTED_CODES: readonly string[] = [
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
];

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
}

export class ApiClient {
  constructor(private readonly apiUrl: string) {}

  async listAgents(signal?: AbortSignal): Promise<Agent[]> {
    return this.request('/agents', agentsSchema, { signal });
  }

  async listRepos(signal?: AbortSignal): Promise<Repo[]> {
    return this.request('/repos', reposSchema, { signal });
  }

  async getConventions(repoId: string, signal?: AbortSignal): Promise<ConventionsOverview> {
    return this.request(`/repos/${encodeURIComponent(repoId)}/conventions`, conventionsSchema, { signal });
  }

  /** Makes the API sync the repo's pull requests from GitHub first. */
  async listPulls(repoId: string, signal?: AbortSignal): Promise<Pull[]> {
    return this.request(`/repos/${encodeURIComponent(repoId)}/pulls`, pullsSchema, {
      timeoutMs: PULLS_TIMEOUT_MS,
      signal,
    });
  }

  /** Makes the API save the PR's current files from GitHub, as opening the PR's page does. */
  async loadPull(pullId: string, signal?: AbortSignal): Promise<void> {
    await this.request(`/pulls/${encodeURIComponent(pullId)}`, pullDetailSchema, {
      timeoutMs: PULLS_TIMEOUT_MS,
      signal,
    });
  }

  async getBlastRadius(pullId: string, signal?: AbortSignal): Promise<BlastRadius> {
    return this.request(`/pulls/${encodeURIComponent(pullId)}/blast`, blastRadiusSchema, { signal });
  }

  async listActiveRuns(pullId: string, signal?: AbortSignal): Promise<ActiveRun[]> {
    return this.request(`/pulls/${encodeURIComponent(pullId)}/runs/active`, activeRunsSchema, { signal });
  }

  /** Every run of a PR, whatever its status. */
  async listRuns(pullId: string, signal?: AbortSignal): Promise<PullRun[]> {
    return this.request(`/pulls/${encodeURIComponent(pullId)}/runs`, pullRunsSchema, { signal });
  }

  async listReviews(pullId: string, signal?: AbortSignal): Promise<Review[]> {
    return this.request(`/pulls/${encodeURIComponent(pullId)}/reviews`, reviewsSchema, { signal });
  }

  async getRun(runId: string, signal?: AbortSignal): Promise<RunResult> {
    return this.request(`/runs/${encodeURIComponent(runId)}`, runResultSchema, { signal });
  }

  /** Starts a paid review. Never send it a second time for the same call. */
  async startReview(pullId: string, agentId: string, signal?: AbortSignal): Promise<StartedReview> {
    return this.request(`/pulls/${encodeURIComponent(pullId)}/review`, startedReviewSchema, {
      method: 'POST',
      body: { agentId },
      timeoutMs: START_REVIEW_TIMEOUT_MS,
      signal,
    });
  }

  private async request<TSchema extends z.ZodType>(
    path: string,
    schema: TSchema,
    { method = 'GET', body, timeoutMs = READ_TIMEOUT_MS, signal }: RequestOptions,
  ): Promise<z.infer<TSchema>> {
    const label = `${method} ${path}`;
    const timeout = AbortSignal.timeout(timeoutMs);

    let response: Response;
    let text: string;

    try {
      response = await fetch(`${this.apiUrl}${path}`, {
        method,
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        ...(body === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      text = await response.text();
    } catch (error) {
      const kind = isNotConnected(error) ? 'unreachable' : 'no_answer';

      throw new ApiError(kind, this.apiUrl, `${label}: ${describeFailure(error)}`);
    }

    if (!response.ok) {
      throw new ApiError(
        getStatusKind(response.status),
        this.apiUrl,
        `${label}: ${response.status} ${text.slice(0, LOGGED_BODY_MAX)}`,
      );
    }

    const parsed = schema.safeParse(parseJson(text));

    if (!parsed.success) {
      throw new ApiError('failed', this.apiUrl, `${label}: unexpected answer: ${parsed.error.message}`);
    }

    return parsed.data;
  }
}

function getStatusKind(status: number): ApiErrorKind {
  if (status === 429) {
    return 'rate_limited';
  }

  if (status === 404) {
    return 'not_found';
  }

  return status >= 400 && status < 500 ? 'refused' : 'failed';
}

/** An answer that isn't JSON becomes `undefined`, which no schema accepts. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function getCause(error: unknown): { code?: unknown; message?: unknown } {
  const cause = error instanceof Error ? error.cause : undefined;

  return typeof cause === 'object' && cause !== null ? cause : {};
}

/** `bad port`: `fetch` refuses some ports, such as 9, without connecting. */
function isNotConnected(error: unknown): boolean {
  const { code, message } = getCause(error);

  return message === 'bad port' || (typeof code === 'string' && NOT_CONNECTED_CODES.includes(code));
}

function describeFailure(error: unknown): string {
  const { code, message } = getCause(error);
  const summary = error instanceof Error ? `${error.name}: ${error.message}` : String(error);

  return [summary, code, message].filter(Boolean).join(' ');
}
