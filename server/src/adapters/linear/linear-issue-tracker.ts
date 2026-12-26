import { z } from 'zod';
import type { IssueTicket, IssueTracker } from '@devdigest/shared';
import { ExternalServiceError } from '../../platform/errors.js';

/** Fixed here: no link from a PR ever decides where a request goes. */
const LINEAR_API_URL = 'https://api.linear.app/graphql';
const REQUEST_TIMEOUT_MS = 10_000;
const TICKET_ID = /^[A-Z][A-Z0-9]{0,9}-[1-9]\d{0,6}$/;

const TICKET_QUERY = `query Ticket($id: String!) {
  issue(id: $id) { identifier title description url state { name } }
}`;
const VIEWER_QUERY = `query Viewer { viewer { name } }`;

/** GraphQL reports a failed query in `errors`, also with status 200. */
const Envelope = z.object({
  data: z.unknown(),
  errors: z.array(z.unknown()).nullish(),
});

const TicketData = z.object({
  issue: z
    .object({
      identifier: z.string(),
      title: z.string(),
      description: z.string().nullish(),
      url: z.string().nullish(),
      state: z.object({ name: z.string() }).nullish(),
    })
    .nullable(),
});

const ViewerData = z.object({
  viewer: z.object({ name: z.string() }),
});

/**
 * Linear over its GraphQL API. Every error has our own text and at most the
 * status: Linear's answer and `fetch`'s errors can quote the key.
 */
export class LinearIssueTracker implements IssueTracker {
  constructor(private apiKey: string) {}

  async getTicket(id: string): Promise<IssueTicket | null> {
    if (!TICKET_ID.test(id)) {
      return null;
    }

    const { issue } = await this.sendQuery(TICKET_QUERY, { id }, TicketData);

    if (!issue) {
      return null;
    }

    return {
      id: issue.identifier,
      title: issue.title,
      description: issue.description ?? null,
      state: issue.state?.name ?? null,
      url: issue.url ?? null,
    };
  }

  async currentUserName(): Promise<string> {
    const { viewer } = await this.sendQuery(VIEWER_QUERY, {}, ViewerData);

    return viewer.name;
  }

  private async sendQuery<T>(
    query: string,
    variables: Record<string, string>,
    dataSchema: z.ZodType<T>,
  ): Promise<T> {
    let status: number;
    let body: unknown;

    try {
      const response = await fetch(LINEAR_API_URL, {
        method: 'POST',
        // A personal API key goes in as it is, without "Bearer".
        headers: { 'content-type': 'application/json', authorization: this.apiKey },
        body: JSON.stringify({ query, variables }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      status = response.status;

      if (!response.ok) {
        await response.body?.cancel();
        throw new ExternalServiceError(`Linear refused the request (status ${status})`);
      }

      // An answer that isn't JSON is left to the shape check, which reports the status.
      body = await response.json().catch(() => {
        return undefined;
      });
    } catch (error) {
      if (error instanceof ExternalServiceError) {
        throw error;
      }

      throw new ExternalServiceError("Linear didn't answer the request");
    }

    const envelope = Envelope.safeParse(body);

    if (envelope.success && envelope.data.errors?.length) {
      throw new ExternalServiceError(`Linear returned an error (status ${status})`);
    }

    const data = dataSchema.safeParse(envelope.success ? envelope.data.data : undefined);

    if (!data.success) {
      throw new ExternalServiceError(`Linear returned an unknown answer (status ${status})`);
    }

    return data.data;
  }
}
