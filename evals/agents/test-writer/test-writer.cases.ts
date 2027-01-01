import type { AgentCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

// In an eval the agent runs read-only (the engine drops Write/Edit/Bash), so it returns the test
// file in its reply instead of writing it.
export const cases: AgentCase[] = [
  {
    name: "writes hermetic tests for a time-dependent function",
    kind: "quality",
    prompt:
      "Write unit tests for isReviewStale (source below, it would live in server/src/modules/reviews/stale-review.ts). " +
      "This is an eval run: do not create or edit files and do not run the suite. Reply with the complete " +
      "test file in one ts code block.\n\n```ts\n" + fx("stale-review.ts") + "```",
    practices: [
      "sets the current time to a fixed date with `vi.setSystemTime(...)` or `vi.useFakeTimers({ now: ... })`, not to the real current time",
      "calls `vi.useRealTimers()` in `afterEach`, `afterAll` or `onTestFinished`, not at the end of a test body",
      "calls the real `isReviewStale` and doesn't mock it or its module",
      "checks the 7-day limit on both sides, with dates that are right when you work them out through the test's helpers: `createdAt` exactly 7 days before the fixed time is stale, and `createdAt` 1 ms later than that is not; a date 1 ms earlier than that, expected to be not stale, is a FAIL",
      "the test file starts with a comment block beginning with `// Covers:` that lists the behaviors tested",
    ],
    threshold: 1.0,
    maxTurns: 12,
  },
];
