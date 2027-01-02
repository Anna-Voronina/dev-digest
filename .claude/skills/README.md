# Skills

Reusable AI skills that provide specialized knowledge and workflows. They live in `.claude/skills/`. Shared with the team via version control.

## Catalog

| Skill | Scope | Description |
|-------|-------|-------------|
| [fastify-best-practices](fastify-best-practices/SKILL.md) | Backend | Fastify routes, plugins, JSON-schema validation, error handling |
| [drizzle-orm-patterns](drizzle-orm-patterns/SKILL.md) | Backend | Drizzle schema, queries, relations, transactions, migrations |
| [postgresql-table-design](postgresql-table-design/SKILL.md) | Backend | Postgres schema design, data types, indexing, constraints |
| [onion-architecture](onion-architecture/SKILL.md) | Backend | Rings, allowed imports and dependency injection for `server/` and `reviewer-core/` |
| [next-best-practices](next-best-practices/SKILL.md) | Frontend | Next.js App Router, RSC boundaries, data fetching, optimization |
| [frontend-architecture](frontend-architecture/SKILL.md) | Frontend | Where client code lives and what it is called: routes, components, domains, shared code, names |
| [react-best-practices](react-best-practices/SKILL.md) | Frontend | React anti-patterns, state management, hooks rules |
| [react-testing-library](react-testing-library/SKILL.md) | Frontend | General-purpose React Testing Library guide with Vitest |
| [unit-testing](unit-testing/SKILL.md) | Full-stack | Rules for regular `*.test.ts` files with Vitest: fixed clock, cleanup, mocks, fake LLM provider, comments above assertions |
| [zod](zod/SKILL.md) | Full-stack | Zod schema validation, parsing, error handling, type inference |
| [typescript-expert](typescript-expert/SKILL.md) | Full-stack | Type-level programming, performance, tooling, migrations |
| [security](security/SKILL.md) | Full-stack | OWASP Top 10:2025, auth, injection, uploads, secrets |
| [mermaid-diagram](mermaid-diagram/SKILL.md) | Shared | Mermaid diagrams in markdown (flowcharts, sequence, ERD, …) |
| [engineering-insights](engineering-insights/SKILL.md) | Shared | Capture non-obvious lessons into the touched module's INSIGHTS.md (append-only) |
| [pr-self-review](pr-self-review/SKILL.md) | Shared | Review local changes with the skills above before a PR, read-only. Manual only |
| [workflow-retro](workflow-retro/SKILL.md) | Shared | Look back at a multi-agent run: tokens, cost, what to improve. Records it in `docs/retro/ledger.md`. Manual only |

## What Are Skills?

Skills are modular packages that extend the AI agent with specialized knowledge and workflows. Unlike `AGENTS.md` (always applied) or agents (invoked for specific tasks), skills are loaded on-demand when the agent determines they're relevant.

### Skills vs Agents

| Type | Scope | Loaded | Purpose |
|------|-------|--------|---------|
| **Skills** (`.md`) | Domain knowledge | On-demand by agent | Specialized knowledge |
| **Agents** (`.md`) | Workflows | Via the Agent tool | Subagent orchestration |

## Creating New Skills

Each skill has:

- `SKILL.md` — Main skill file with rules and conventions (required)
- `examples.md` — Code examples showing good/bad patterns (recommended)
- `references.md` — Sources and rationale (optional)
