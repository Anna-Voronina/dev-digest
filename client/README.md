# `@devdigest/web` — the studio (Next.js 15)

The DevDigest UI: import repos, browse pull requests, run and read AI reviews,
and author agents. App Router + React Server/Client components, data via
**TanStack Query** hooks over the Fastify API. (This is the starter surface;
later milestones add the Skills, Memory, Eval, Brief, multi-agent, CI, and
dashboard screens.)

- **Stack:** Next.js 15 (App Router), React 19, TanStack Query, `next-intl`
  (messages in `messages/<locale>/*.json`), `recharts`, `mermaid`,
  `react-markdown`. UI primitives are vendored under `src/vendor/ui`
  (`@devdigest/ui`) and shared Zod contracts under `src/vendor/shared`
  (`@devdigest/shared`).
- **API base:** `NEXT_PUBLIC_API_BASE` (default `http://localhost:3001`), used by
  `src/lib/api.ts`. Data hooks live in `src/lib/hooks/*` and
  `src/domains/*/{queries,mutations}.ts`.
- **Run:** `pnpm dev` (`:3000`). **Test:** `pnpm test` (vitest + jsdom, fetch
  mocked — no API needed). **Typecheck:** `pnpm typecheck`.

## UI route map

Routes (`src/app/**/page.tsx`) and the API surface each leans on (via
`src/lib/hooks/*` and `src/domains/*/{queries,mutations}.ts` → `src/lib/api.ts`):

```mermaid
flowchart TD
  ROOT["/"] -->|"useRepos → GET /repos"| PULLS["/repos/:repoId/pulls<br/>PR list"]
  ONB["/onboarding<br/>add repo"] -->|"POST /repos"| API[("Fastify API")]
  PULLS --> PR["/pulls/:number<br/>review detail<br/>(overview · diff · findings)"]

  CONV["/repos/:repoId/conventions<br/>extracted conventions · create skill"] --> SKILL

  CTX["/repos/:repoId/context<br/>project documents · preview · attach"]

  AGENTS["/agents"] --> AGENT["/agents/:id<br/>editor (config · skills · context)"]
  SKILLS["/skills<br/>skill cards · create · import"] --> SKILL["/skills/:id<br/>editor (config · preview · context · versions)"]
  SETTINGS["/settings/:section<br/>API keys · models"]

  PULLS -->|"GET /repos/:id/pulls · /repos/:id/index-state"| API
  PR -->|"GET /pulls/:id · /reviews · /pulls/:id/comments<br/>POST /pulls/:id/review · /findings/:id/(accept|dismiss)<br/>GET · POST /pulls/:id/intent<br/>GET · POST /pulls/:id/brief<br/>GET /pulls/:id/smart-diff<br/>GET /pulls/:id/blast · /pulls/:id/history<br/>GET /repos/:id/index-state · POST /repos/:id/resync"| API
  AGENTS -->|"/agents · /agents/:id · /agents/:id/skills<br/>Context tab: GET /repos/:id/documents · /documents/text · /attachments<br/>PUT /repos/:id/agents/:agentId/attachments<br/>POST /repos/:id/resync · GET /repos/:id/index-state"| API
  SKILLS -->|"/skills · /skills/:id · /skills/:id/versions · /skills/:id/injection-check · /skills/import/*<br/>Context tab: GET /repos/:id/documents · /documents/text · /attachments<br/>PUT /repos/:id/skills/:skillId/attachments<br/>POST /repos/:id/resync · GET /repos/:id/index-state"| API
  CONV -->|"/repos/:id/conventions · /repos/:id/conventions/extract<br/>/conventions/:id · POST /skills"| API
  SETTINGS -->|"/settings · /providers"| API
  CTX -->|"GET /repos/:id/documents · /documents/text · /attachments<br/>POST /repos/:id/attachments/changes<br/>POST /repos/:id/resync · GET /repos/:id/index-state"| API
```

Cross-cutting chrome lives in `src/components/app-shell` (nav, breadcrumbs,
`g`-then-key shortcuts). Pages are thin; feature logic sits in colocated
`_components/<Name>/` folders, each with its own `*.test.tsx`.

The "Context" tab of the agent and skill editors is one component, `src/app/_components/ContextTab`. It attaches the documents of the active repository to the agent or the skill, loads nothing until the tab is first opened, and then stays mounted, so unsaved changes survive a visit to another tab.

This is the existing layout. New code follows the `frontend-architecture` skill
(`.claude/skills/frontend-architecture/SKILL.md`), which puts logic and new data
hooks in `src/domains/<domain>/`.

## Testing

Component/interaction tests (`*.test.tsx`) run under vitest + jsdom with `fetch`
mocked, so they need neither the API nor a browser. The real browser journeys
(client + API + seeded DB) are covered by the deterministic agent-browser suite
in [`../e2e`](../e2e/README.md) and the `e2e-web.yml` workflow. See
[`../TESTING.md`](../TESTING.md).
