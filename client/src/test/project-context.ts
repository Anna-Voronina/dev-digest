/* Fixtures and a fake API for the Project Context tests. The fake keeps its state, so a
   test can change what the next request gets. */
import { vi } from "vitest";
import type {
  AgentAttachments,
  DocumentType,
  ProjectAttachments,
  ProjectDocument,
  ProjectDocuments,
  SkillAttachments,
} from "@devdigest/shared";

export const REPO = {
  id: "r1",
  owner: "acme",
  name: "api",
  full_name: "acme/api",
  default_branch: "develop",
};

export function buildDocument(path: string, overrides: Partial<ProjectDocument> = {}): ProjectDocument {
  const type: DocumentType = path.startsWith("specs/") ? "specs" : "docs";

  return { path, type, size_bytes: 400, tokens: 100, problem: null, agent_count: 0, ...overrides };
}

export function buildOverview(
  documents: ProjectDocument[],
  overrides: Partial<ProjectDocuments> = {},
): ProjectDocuments {
  return {
    is_cloned: true,
    commit: "abc1234def5678",
    search_pattern: "**/docs/**/*.md **/INSIGHTS.md",
    documents,
    ...overrides,
  };
}

export function buildSkillAttachments(id: string, name: string, paths: string[] = []): SkillAttachments {
  return {
    id,
    name,
    documents: paths.map((path) => {
      return { path, type: path.startsWith("specs/") ? ("specs" as const) : ("docs" as const) };
    }),
  };
}

export function buildAgentAttachments(
  id: string,
  name: string,
  paths: string[] = [],
  activeSkillIds: string[] = [],
): AgentAttachments {
  return { ...buildSkillAttachments(id, name, paths), active_skill_ids: activeSkillIds };
}

export function respondJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function respondError(message: string, status = 500): Response {
  return respondJson({ error: { code: "error", message } }, status);
}

export interface IApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

export interface IProjectApi {
  overview: ProjectDocuments;
  attachments: ProjectAttachments;
  /** Text by path; a path without one gets "Text of <path>". */
  texts: Record<string, string | null>;
  repos: unknown[];
  /** Every request, in order. */
  requests: IApiRequest[];
  /** Return a response (or a promise of one) to answer a request yourself. */
  override: ((request: IApiRequest) => Response | Promise<Response> | undefined) | null;
  countRequests: (method: string, pathEnd: string) => number;
}

function saveList(api: IProjectApi, request: IApiRequest): void {
  const [, kind, ownerId] = /\/(agents|skills)\/([^/]+)\/attachments$/.exec(request.path)!;
  const { paths } = request.body as { paths: string[] };
  const list = kind === "agents" ? api.attachments.agents : api.attachments.skills;

  api.attachments = {
    ...api.attachments,
    [kind!]: list.map((entry) => {
      return entry.id === ownerId
        ? { ...entry, documents: buildSkillAttachments(entry.id, entry.name, paths).documents }
        : entry;
    }),
  };
}

export function stubProjectApi(initial: Partial<IProjectApi> = {}): IProjectApi {
  const api: IProjectApi = {
    overview: buildOverview([]),
    attachments: { agents: [], skills: [] },
    texts: {},
    repos: [REPO],
    requests: [],
    override: null,
    countRequests: (method, pathEnd) => {
      return api.requests.filter((request) => request.method === method && request.path.endsWith(pathEnd)).length;
    },
    ...initial,
  };

  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const address = new URL(url);
    const request: IApiRequest = {
      method: init?.method ?? "GET",
      path: address.pathname,
      query: address.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    api.requests.push(request);
    const own = api.override?.(request);

    if (own) {
      return own;
    }

    if (request.path === "/repos") {
      return respondJson(api.repos);
    }

    if (request.path.endsWith("/documents/text")) {
      const path = request.query.get("path")!;

      return respondJson({ path, text: path in api.texts ? api.texts[path] : `Text of ${path}` });
    }

    if (request.path.endsWith("/documents")) {
      return respondJson(api.overview);
    }

    if (request.method === "PUT") {
      saveList(api, request);
    }

    if (request.path.includes("/attachments")) {
      return respondJson(api.attachments);
    }

    return respondError("Not found", 404);
  });

  return api;
}
