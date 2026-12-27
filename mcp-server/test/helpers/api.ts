/** A fake DevDigest API on a random loopback port. Tests never reach a real one. */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { onTestFinished } from 'vitest';

export interface FakeRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: string;
}

/** `drop` closes the connection without an answer, `hang` never answers. */
export type FakeReply = { status?: number; json?: unknown; raw?: string } | 'drop' | 'hang';

export type FakeRoute = FakeReply | ((request: FakeRequest) => FakeReply | Promise<FakeReply>);

export interface FakeApi {
  url: string;
  requests: FakeRequest[];
  /** `route` is a method and a path, such as `GET /agents`. Replaces an earlier answer. */
  on: (route: string, answer: FakeRoute) => void;
  /** Every request as `METHOD /path`, in the order it arrived. */
  listCalls: () => string[];
  countCalls: (route: string) => number;
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;

  return `http://127.0.0.1:${port}`;
}

async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

/** An address that nothing listens on. */
export async function getStoppedApiUrl(): Promise<string> {
  const server = createServer();
  const url = await listen(server);
  await closeServer(server);

  return url;
}

export async function startFakeApi(): Promise<FakeApi> {
  const routes = new Map<string, FakeRoute>();
  const requests: FakeRequest[] = [];

  const server = createServer(async (incoming, response) => {
    let body = '';

    for await (const chunk of incoming) {
      body += chunk;
    }

    const request = { method: incoming.method ?? '', path: incoming.url ?? '', headers: incoming.headers, body };
    requests.push(request);

    const route = routes.get(`${request.method} ${request.path}`) ?? { status: 500, json: { error: 'no fake route' } };
    const reply = typeof route === 'function' ? await route(request) : route;

    if (reply === 'hang') {
      return;
    }

    if (reply === 'drop') {
      incoming.socket.destroy();
      return;
    }

    response.writeHead(reply.status ?? 200, { 'content-type': 'application/json' });
    response.end(reply.raw ?? JSON.stringify(reply.json));
  });

  const url = await listen(server);

  onTestFinished(async () => {
    await closeServer(server);
  });

  const listCalls = () => {
    return requests.map((request) => {
      return `${request.method} ${request.path}`;
    });
  };

  return {
    url,
    requests,
    on: (route, answer) => {
      routes.set(route, answer);
    },
    listCalls,
    countCalls: (route) => {
      return listCalls().filter((call) => {
        return call === route;
      }).length;
    },
  };
}
