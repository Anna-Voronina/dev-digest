# Specs

What the product must do, for features that change the behavior of several packages.

- **One package only:** the spec goes in that package's folder: `client/specs/`, `server/specs/`, `reviewer-core/specs/` or `mcp-server/specs/`.
- **`e2e/specs/`** holds test flows, not requirements.
- **How something works** goes in `docs/`, and how it will be built in `docs/plans/`.

## Rules

- **One spec, one feature.** When the behavior changes, update the same file before the code, and add a line to its changelog.
- **Name:** `<YYYY-MM-DD>-<feature>.md`, with the date of creation. Older specs keep their names.
- **No implementation details.** Workflow diagrams, communication between modules and the contracts between them are fine.

## Status

It describes the latest change to the spec. Older specs without a status are implemented.

- **`draft`:** waits for answers or the user's approval. Never plan from it.
- **`approved`:** the user approved it, and no open questions are left. Commit it before the build, so that git has the approved version.
- **`implemented`:** the code does what it says.

New specs are written by [`spec-creator`](../.claude/agents/spec-creator.md).
