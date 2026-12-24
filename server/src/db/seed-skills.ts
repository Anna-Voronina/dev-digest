/**
 * Built-in skills used by the seed, and which seeded agent gets which of them.
 *
 * The texts are the project's own and are reviewed like code, so the seed marks
 * them as `clean` without the injection check: seeding must work without a model
 * key. Editing a skill here only affects freshly seeded workspaces.
 */
import type { SkillType } from '@devdigest/shared';

export interface SeedSkill {
  name: string;
  description: string;
  type: SkillType;
  body: string;
}

export const SEED_SKILLS: SeedSkill[] = [
  {
    name: 'uncovered-branches',
    description:
      'Flag new or changed branches in the diff that no test in the PR exercises.',
    type: 'rubric',
    body: `# Uncovered branches

For every \`if\`/\`else\`, \`switch\` case, early return, \`catch\`, \`??\`/\`||\` fallback and ternary that this diff adds or changes, find a test in the diff that drives execution into it.

## Flag
- A branch no test reaches. Most often this is the error path, the \`else\` or the early return.
- A test that reaches the branch but asserts nothing about its outcome.
- Only the happy path is tested, although the change adds validation or error handling.

## Don't flag
- Branches this diff doesn't touch.
- Purely defensive code: exhaustive \`never\` checks, unreachable asserts.

## How to report
- Cite the uncovered branch in the source file, not the test file.
- Name the input that would reach it, e.g. "no test calls \`parseQuantity\` with an empty string".
- Severity: WARNING.`,
  },
  {
    name: 'edge-cases',
    description:
      'Flag tests for changed code that skip boundary and empty inputs: null, empty, zero, limits and duplicates.',
    type: 'rubric',
    body: `# Missing edge cases

For each function the diff changes, list the inputs its code handles or should handle, and check the tests cover the edges.

## Edges to check
- Strings: empty, whitespace only, very long, non-ASCII.
- Numbers: 0, negative, the exact limit and limit ± 1, NaN.
- Collections: empty, one item, duplicates, the maximum size.
- Optional values: null, undefined, a missing key.
- Time: month end, time zones, DST.
- Async: rejection, timeout, two calls at once.

## Flag
- The code explicitly handles an edge case (a guard, a clamp, a default) but no test uses that input.
- A boundary comparison (\`<\` vs \`<=\`) changed and no test sits exactly on the boundary.

## How to report
- One finding per function, listing the missing inputs.
- Cite the line that handles (or should handle) the edge.
- Severity: WARNING when the code handles the edge explicitly, otherwise SUGGESTION.`,
  },
  {
    name: 'over-mocking',
    description:
      'Flag tests that mock so much that they can no longer fail when the real code is wrong.',
    type: 'convention',
    body: `# Excessive mocking

## Flag
- The module under test is itself mocked, partly or fully.
- A test asserts only that a mock was called (\`toHaveBeenCalled\`) and never checks the result or the state.
- A mock returns exactly the value the assertion expects, so the test checks the mock rather than the code.
- Pure functions, value objects or simple helpers are mocked instead of used.
- A test that claims to test a query or a repository mocks the database client.

## Don't flag
- Mocks at real boundaries: network, clock, randomness, third-party APIs, the file system.

## How to report
- Cite the mock or assertion lines in the test.
- Name a real bug in the code under test that this test would still pass with.
- Severity: WARNING.`,
  },
  {
    name: 'flaky-tests',
    description:
      'Flag tests in the diff whose result can change between runs without a code change.',
    type: 'rubric',
    body: `# Flaky tests

## Flag
- Real time: \`Date.now()\`, \`new Date()\` or timers without fake timers.
- Fixed waits: \`setTimeout\`, \`sleep\`, \`waitForTimeout(500)\` used to "let things settle".
- Unseeded randomness: \`Math.random()\`, random ids or faker without a seed.
- Order dependence: state shared between tests, missing cleanup in \`afterEach\`, a test that passes only after another one.
- A missing \`await\` on an assertion or a promise (\`expect(...).resolves\`, fire-and-forget calls).
- Asserting the order of unordered results: \`Object.keys\`, a \`Set\`, DB rows without \`ORDER BY\`.
- Real network, real ports or the real file system.
- Dependence on the machine's time zone or locale.

## Don't flag
- The same patterns when the test controls them: fake timers, a fixed seed, sorting before comparing.

## How to report
- Cite the line that brings in the nondeterminism.
- Name the fix: fake timers, a seed, \`await\`, sort before comparing.
- Severity: WARNING, or SUGGESTION if it's only theoretically flaky.`,
  },
  {
    name: 'breaking-change',
    description:
      'Flag any change that breaks existing callers of a public contract — a removed or renamed route, field or parameter, a changed type or HTTP method, or a newly required input — unless the old form stays available. Name the caller that breaks.',
    type: 'rubric',
    body: `# Breaking change

A contract is public when code outside the change depends on it: another package, the web client, external API users, a generated SDK. When a repo keeps several copies of a contract (for example one for the server and one for the client), every copy is public.

## Flag

- A route removed, its path renamed, its method changed (\`PUT\` → \`PATCH\`), or a path parameter renamed.
- A request that needs a new field, or accepts less than before: a lower \`max()\`, a removed enum value, a stricter format.
- A response field removed or renamed, its type changed (\`number\` → \`string\`, object → array), or its nesting changed.
- A status code or error body that changes meaning (\`404\` → \`200\` with \`null\`).
- A shared contract changed in only one of its copies.

## Severity

- **CRITICAL:** existing callers break now, and there's no compatibility path.
- **WARNING:** it breaks behind a compatibility path that has no removal plan, or you can't confirm a caller exists.

## Bad

\`\`\`ts
// server/src/vendor/shared/contracts/knowledge.ts
export const ConventionCandidate = z.object({
  id: z.string(),
  commit_sha: z.string().nullable(), // was: evidence_commit_sha
  // ...
});
\`\`\`

The client still reads \`evidence_commit_sha\`. It now gets \`undefined\`, and every "Open on GitHub" link disappears. CRITICAL.

## Good

\`\`\`ts
export const ConventionCandidate = z.object({
  id: z.string(),
  commit_sha: z.string().nullable(),
  /** @deprecated Use \`commit_sha\`. Removed after 2027-03-01. */
  evidence_commit_sha: z.string().nullable(),
  // ...
});
\`\`\`

Both fields are sent during a deprecation period, and new code reads \`commit_sha\`. Or: the rename lands in both contract copies and every reader in the same PR.

## Don't flag

- New optional request fields, new response fields, new routes.
- Types that never leave the module that defines them.`,
  },
  {
    name: 'deprecation-policy',
    description:
      'Flag a public route, field or parameter that is removed or renamed without a deprecation period, and a deprecation that has no replacement, no removal date or version, or no marker callers can see. Deprecate first, remove later.',
    type: 'rubric',
    body: `# Deprecation policy

A proper deprecation has four parts:
1. **The old form still works,** next to its replacement.
2. **A visible marker:**
   - \`@deprecated\` in JSDoc on the type or schema field, so editors strike it through for callers
   - \`Deprecation\` (RFC 9745) and \`Sunset\` (RFC 8594) response headers on a deprecated route
3. **A named replacement.**
4. **A removal date or version,** also in the changelog if the repo has one.

## Flag

- Removal or rename with no deprecation period. When breaking-change already reports it, put the deprecation fix into that finding instead of a second one.
- A deprecation with no replacement, or no removal date or version.
- Removing something before its announced removal date.

## Severity

- **WARNING:** removal before the announced date, or a deprecation with no replacement.
- **SUGGESTION:** a deprecation with no removal date, or no visible marker.

## Bad

\`\`\`ts
// The PUT route is deleted in the same PR that adds PATCH.
app.patch('/conventions/:id', { schema: { params: IdParams, body: UpdateConventionInput } }, updateHandler);
\`\`\`

Every client still sending \`PUT /conventions/:id\` gets a 404 from the day this merges.

## Good

\`\`\`ts
app.patch('/conventions/:id', { schema: { params: IdParams, body: UpdateConventionInput } }, updateHandler);

// Deprecated 2026-12-22. Kept until 2027-03-01 so older clients keep working.
app.put('/conventions/:id', { schema: { params: IdParams, body: UpdateConventionInput } }, async (req, reply) => {
  reply.header('Deprecation', '@1797897600'); // RFC 9745: deprecated since 2026-12-22
  reply.header('Sunset', 'Mon, 01 Mar 2027 00:00:00 GMT');

  return updateHandler(req, reply);
});
\`\`\`

For a field: keep it, add \`/** @deprecated Use commit_sha. Removed after 2027-03-01. */\`, and send both fields until that date.`,
  },
  {
    name: 'response-schema',
    description:
      "Flag changes to a response's structure that callers will feel — a field's type, whether it is required or nullable, enum values, nesting, or a schema that no longer matches what the handler returns. Say which assumption in the caller breaks.",
    type: 'rubric',
    body: `# Response schema

Callers are written against the shape a response had yesterday. Check every response type the diff touches: route response schemas, shared contract types, and the mappers that build the response objects.

## Flag

- **Required → optional, or non-null → nullable:** code that reads the field without a check now crashes or renders "null".
- **Type changes:** ids or money between \`number\` and \`string\`, date formats, a single value becoming an array.
- **Enums:** a new value breaks callers that handle every value (\`switch\`, \`Record<Status, ...>\`); a removed value breaks callers that send or compare it.
- **Nesting:** \`{ candidates }\` becomes \`{ data: { candidates } }\`.
- **Schema vs reality:** the handler returns fields the schema doesn't declare (leaking internal columns) or misses fields it does.

## Severity

- **CRITICAL:** a type change, or a removed required field, that an existing reader uses.
- **WARNING:** a field becomes optional or nullable, an enum gains a value, internal fields leak into the response.
- **SUGGESTION:** a changed field has no description.

## Bad

\`\`\`ts
export const ConventionStatus = z.enum(['pending', 'accepted', 'rejected', 'archived']);
\`\`\`

The client keys its tabs by \`Record<ConventionStatus, ...>\` and maps over three tabs. An \`archived\` convention appears in no tab and in no count. WARNING.

## Good

\`\`\`ts
export const ConventionStatus = z.enum(['pending', 'accepted', 'rejected', 'archived']);
// Same PR: both contract copies updated, CONVENTION_TABS and the tab labels
// gain "archived", and the client test covers the new tab.
\`\`\`

The new value ships together with every reader that has to handle it.

## Don't flag

- New fields added to a response.
- A wider type on a request field (accepting more is safe).`,
  },
  {
    name: 'semver-discipline',
    description:
      "When the repo versions its API or packages, flag a version bump that doesn't match the change — a breaking change needs a major bump (a minor bump below 1.0.0), a backward-compatible addition a minor bump, a fix a patch. Don't flag repos that don't version.",
    type: 'rubric',
    body: `# Semver discipline

First find how the repo versions. A version can live in:
- the \`version\` of a published package's \`package.json\`
- a route prefix (\`/v1/...\`)
- OpenAPI \`info.version\`
- a \`CHANGELOG.md\` with version headings

If there is none (every package at \`0.0.0\`, unversioned routes), don't flag anything here.

## Rules (SemVer 2.0.0)

- **MAJOR** for an incompatible API change: anything the breaking-change rules flag.
- **MINOR** for a backward-compatible addition: a new route, a new optional field.
- **PATCH** for a backward-compatible fix.
- Below 1.0.0 anything may change, but the usual practice is a minor bump for a breaking change. Say which rule you applied.
- A path-versioned API breaks by adding \`/v2/...\` next to \`/v1/...\`, never by changing \`/v1/...\` in place.

## Severity

- **WARNING:** a breaking change with only a patch or minor bump, or none.
- **SUGGESTION:** a version bump with no changelog entry.
- When breaking-change already reports the change, add the version fix to that finding instead of a second finding.

## Bad

\`\`\`diff
 // packages/api-client/package.json
-  "version": "2.3.1",
+  "version": "2.3.2",
\`\`\`

In the same PR the response field \`amount\` changes from \`number\` to \`string\`. A patch bump tells every caller the upgrade is safe, and it isn't. WARNING.

## Good

\`\`\`diff
-  "version": "2.3.1",
+  "version": "3.0.0",
\`\`\`

\`\`\`markdown
## 3.0.0
- BREAKING: \`amount\` is now a decimal string. Parse it with \`Number(amount)\`.
\`\`\`

With path versions:

\`\`\`ts
app.put('/v1/conventions/:id', updateHandler);   // unchanged
app.patch('/v2/conventions/:id', updateHandler); // the new form
\`\`\``,
  },
];

/** Skill names per seeded agent, in prompt order. */
export const SEED_AGENT_SKILLS: Record<string, string[]> = {
  'Test Quality Reviewer': ['uncovered-branches', 'edge-cases', 'over-mocking', 'flaky-tests'],
  'API Contract Reviewer': ['breaking-change', 'deprecation-policy', 'response-schema', 'semver-discipline'],
};
