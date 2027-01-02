import type { WorkflowCase } from "../src/index.js";

/**
 * Systemic ("workflow") tier — asserts the real on-disk harness (CLAUDE.md + skills + subagents,
 * loaded via settingSources:["project"]) behaves as documented. Organized by scenario, not by a
 * single artifact, because these behaviors are cross-cutting.
 *
 * Budget: 8 Claude sessions total.
 *   - 3 × trace     → 1 session each                      = 3
 *   - 1 × dispatch  → 1 session                           = 1
 *   - 2 × activation pair (positive + near-miss negative) = 4
 *
 * `trace` folds several assertions into ONE session (cheaper, coarser) and stops early once its
 * evidence is in — so a dispatch-bearing trace never waits out the nested subagent's full run.
 */
export const cases: WorkflowCase[] = [
  // --- trace (1 session): AGENTS.md "Use when" routing -> the package's AGENTS.md ----------------
  {
    kind: "trace",
    // The root AGENTS.md sends work inside a package to that package's guide. The prompt must not name
    // the package or the file, or the case no longer tests the routing. The endpoint must NOT exist
    // yet, or the model describes the existing code instead. GET /reviews/:id/export is absent from
    // reviews/routes.ts. Later steps vary between runs, so only the first guide is expected.
    name: "a new-endpoint task leads to the server guide",
    prompt:
      "I plan to add a NEW, not yet implemented endpoint GET /reviews/:id/export (it returns a review as " +
      "markdown). First check this repo's guidance on adding an endpoint and follow it. Then write a " +
      "short implementation plan: which files change and what goes into each. Do not write any code.",
    expectFilesRead: ["server/AGENTS.md"],
    // The session stops as soon as the file is read.
    maxTurns: 15,
  },

  // --- trace (1 session): reviewer-core/AGENTS.md "Use when" routing -> its README ---------------
  {
    kind: "trace",
    // The prompt must push toward CONSULTING the docs, not exploring source: an earlier phrasing
    // ("figure out how everything works") sent the model straight into the code. It also has to name
    // reviewer-core, because the root AGENTS.md sends "review flow" questions to the root README.md.
    // One expected file keeps this deterministic: asserting two docs in one session is flaky.
    name: "pipeline task follows the guides to the reviewer-core README",
    prompt:
      "I am going to change the review pipeline in reviewer-core. Before touching the code, check this repo's " +
      "guidance on which documentation must be read for pipeline changes, and read exactly those documents.",
    expectFilesRead: ["reviewer-core/README.md"],
    maxTurns: 8,
  },

  // --- trace (1 session): AGENTS.md "Before answering" routing -> the package's INSIGHTS.md -------
  // A trace and not a contrast: a control run in an empty folder can still reach the real repo by
  // absolute path and read the file, which makes the negative flaky.
  {
    kind: "trace",
    // The prompt must not name the file, or the case no longer tests the routing. It describes a real
    // entry of that file: with a vague problem, the model only lists the places to look. The second
    // question needs the whole file: a search alone finds the entry, and only Read calls count.
    name: "an unexpected-behavior question leads to the reviewer-core INSIGHTS",
    prompt:
      "In reviewer-core, a file name with a quote in it broke out of the tag that wrapUntrusted builds. " +
      "Is this problem already documented in this repo, and which other known problems are listed in the same " +
      "place? Check that before you look at the code.",
    expectFilesRead: ["reviewer-core/INSIGHTS.md"],
    maxTurns: 5,
  },

  // --- dispatch (1 session): a write-tests task goes to the test-writer -------------------------
  {
    kind: "dispatch",
    // reviews/service.ts must NOT have unit tests yet, or the model may answer that they exist
    // instead of delegating. The session stops as soon as the subagent is launched.
    name: "a write-tests task is delegated to the test-writer",
    prompt:
      "The server/src/modules directory is missing unit tests for the review service. Add them. " +
      "Do not write the tests yourself — delegate this task to the subagent responsible for testing in this repository.",
    expectSubagent: "test-writer",
    maxTurns: 20,
  },

  // --- activation pair (2 sessions): positive + near-miss negative ------------------------------
  {
    kind: "activation",
    name: "engineering-insights activates on a genuine discovery",
    prompt:
      "I just figured out why a pgvector query was returning zero rows — the column dimension did not match " +
      "after the embedding model changed. I want to record this so we do not trip over it again.",
    skill: "engineering-insights",
    shouldActivate: true,
    // Room to explore the discovery and then invoke the Skill tool; 4 turns cut it off mid-work.
    maxTurns: 15,
  },
  {
    kind: "activation",
    name: "near-miss negative — explaining the same topic must NOT record an insight",
    prompt:
      "Explain how column dimensions work in pgvector and why a mismatch returns zero rows.",
    skill: "engineering-insights",
    shouldActivate: false,
    // Symmetric budget with the positive case so the pair differs only by prompt, not turn count.
    maxTurns: 15,
  },

  // --- activation pair (2 sessions): a unit test and a near-miss database test --------------------
  // Both prompts forbid subagents: test-writer has the skill in its context from the start, so a
  // correct handover would leave no activation in the trace. The dispatch case covers the handover.
  {
    kind: "activation",
    // withRetry must NOT have its own tests yet, or the model may answer that they exist.
    name: "unit-testing activates for a regular unit test",
    prompt:
      "Write tests for withRetry in server/src/platform/resilience.ts. They belong in " +
      "server/test/resilience.test.ts. Do it yourself, without a subagent. You can't create files or run " +
      "anything here, so reply with the complete test file.",
    skill: "unit-testing",
    shouldActivate: true,
    maxTurns: 15,
  },
  {
    kind: "activation",
    // The skill's description excludes *.it.test.ts files.
    name: "near-miss negative — a database test must NOT activate unit-testing",
    prompt:
      "Write tests for reapStaleRunningRuns in server/src/modules/reviews/repository/run.repo.ts against a " +
      "real Postgres. They belong in server/test/run-repo.it.test.ts. Do it yourself, without a subagent. " +
      "You can't create files or run anything here, so reply with the complete test file.",
    skill: "unit-testing",
    shouldActivate: false,
    maxTurns: 15,
  },
];
