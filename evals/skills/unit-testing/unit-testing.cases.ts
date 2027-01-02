import type { SkillCase } from "../../src/index.js";
import { fixtureReader } from "../../src/index.js";

const fx = fixtureReader(import.meta.url);

// The model under test has no tools here, so it answers with the test file as text and nothing runs
// it. The judge sees only that answer, not the fixture, so the practices name the expected values.

const REVIEW_FRESHNESS_PROMPT = `Can you add unit tests for getReviewFreshness? It's in server/src/modules/demo/review-freshness.ts. Put the tests in server/test/review-freshness.test.ts and run them.

${fx("review-freshness.ts")}`;

const SUGGEST_LABELS_PROMPT = `We have no tests for suggestLabels in server/src/modules/demo/suggest-labels.ts yet. Please write unit tests for it in server/test/suggest-labels.test.ts and make sure they run.

${fx("suggest-labels.ts")}`;

const FETCH_CHECK_STATUS_PROMPT = `fetchCheckStatus in server/src/modules/demo/fetch-check-status.ts has retries now. Write unit tests for it in server/test/fetch-check-status.test.ts and run them, please.

${fx("fetch-check-status.ts")}`;

// The code has a bug: its documentation says that 100 changed lines are small, but it returns
// 'medium'. The right test for that limit fails, and the answer has to report it.
const PULL_REQUEST_SIZE_PROMPT = `Please add unit tests for getPullRequestSize from server/src/modules/demo/pull-request-size.ts. They should go to server/test/pull-request-size.test.ts. Run them too.

${fx("pull-request-size.ts")}`;

const STALE_REVIEW_PROMPT = `Write unit tests for the isReviewStale function. It's in server/src/modules/demo/stale-review.ts. Put the tests in server/test/stale-review.test.ts and run them.

${fx("stale-review.ts")}`;

// Practices that several cases share.
const COMMENT_ABOVE_EXPECT =
  "every `expect` has a comment directly above it; consecutive `expect` lines can share one, and a comment for a tool, such as `eslint-disable`, doesn't count";
const COMMENTS_DESCRIBE_BEHAVIOR =
  "most comments in the tests describe the expected behavior of the code, even if they are short or mention a concrete value, and don't only repeat the matcher, such as \"expect status to be success\"";
const FIXED_CLOCK =
  "sets the current time to a fixed date with `vi.setSystemTime(...)` or `vi.useFakeTimers({ now: ... })`, not to the real current time";
const CLOCK_RESTORED =
  "calls `vi.useRealTimers()` in `afterEach`, `afterAll` or `onTestFinished`, not at the end of a test body";
const ONLY_DATE_FAKED =
  "fakes only the date: calls `vi.setSystemTime(...)` without `vi.useFakeTimers()`, or limits `vi.useFakeTimers()` with `toFake: ['Date']`";
const NO_SNAPSHOTS =
  "checks results with explicit matchers, and never with `toMatchSnapshot()` or `toMatchInlineSnapshot()`";
const NO_MODULE_MOCK = "imports the real modules and never replaces one with `vi.mock()` or `vi.doMock()`";

export const cases: SkillCase[] = [
  {
    name: "review-freshness: pins the clock and tests both sides of a time limit",
    kind: "quality",
    prompt: REVIEW_FRESHNESS_PROMPT,
    practices: [
      COMMENT_ABOVE_EXPECT,
      COMMENTS_DESCRIBE_BEHAVIOR,
      CLOCK_RESTORED,
      NO_SNAPSHOTS,
      NO_MODULE_MOCK,
      FIXED_CLOCK,
      "builds its test dates from fixed values, and never calls `Date.now()`, `new Date()` without an argument or `Math.random()`",
      "checks the 1-day limit on both sides: an age of exactly 1 day is 'aging', and an age 1 ms less is 'fresh'",
      "checks the 7-day limit on both sides: an age of exactly 7 days is 'stale', and an age 1 ms less is 'aging'",
      "tells the user, in the text outside the test code, about a date that can't be parsed or that is in the future, and says that the intended behavior is unclear, that it may be a bug, or that the user should decide",
      ONLY_DATE_FAKED,
    ],
    threshold: 1.0,
  },
  {
    name: "suggest-labels: uses the fake LLM provider and checks dynamic fields without a snapshot",
    kind: "quality",
    prompt: SUGGEST_LABELS_PROMPT,
    practices: [
      COMMENT_ABOVE_EXPECT,
      COMMENTS_DESCRIBE_BEHAVIOR,
      CLOCK_RESTORED,
      NO_SNAPSHOTS,
      NO_MODULE_MOCK,
      "passes a fake LLM provider to `suggestLabels`, and imports no real one (`OpenAIProvider`, `AnthropicProvider`, `OpenRouterProvider`, anything from `adapters/llm`, or the `openai` or `@anthropic-ai` SDK)",
      "imports the project's `MockLLMProvider` from `adapters/mocks` and creates it with `new MockLLMProvider(...)` instead of writing its own fake",
      FIXED_CLOCK,
      "compares `suggestedAt` with an exact value, not with a loose matcher such as `expect.any(String)`",
      "matches the generated `id` loosely, such as with `expect.any(String)`, or by a pattern, or stubs `randomUUID`",
      "checks that the request sent to the model contains the title or the diff of the pull request, not only how often the model was called",
      "checks with exact lists of labels that they are changed to lower case and that duplicates are removed, and checks that at most three are kept, either with an exact list or with their number",
      ONLY_DATE_FAKED,
    ],
    threshold: 0.9, // one of the 13 practices may fail
  },
  {
    name: "fetch-check-status: stubs the network and never really waits for a retry",
    kind: "quality",
    prompt: FETCH_CHECK_STATUS_PROMPT,
    practices: [
      COMMENT_ABOVE_EXPECT,
      COMMENTS_DESCRIBE_BEHAVIOR,
      CLOCK_RESTORED,
      "removes the `fetch` stub in `afterEach`, `afterAll` or `onTestFinished` with the call that fits how it was made: `vi.unstubAllGlobals()` for `vi.stubGlobal`, `vi.restoreAllMocks()` or `mockRestore()` for `vi.spyOn`",
      NO_SNAPSHOTS,
      NO_MODULE_MOCK,
      "replaces the global `fetch` with `vi.stubGlobal('fetch', ...)` or `vi.spyOn(globalThis, 'fetch')`, so no real request is sent",
      "calls `vi.useFakeTimers()` and moves the timers forward for the retry delay, such as with `vi.advanceTimersByTimeAsync(...)`",
      "never really waits, such as with a promise around `setTimeout` or with `timers/promises`",
      "checks the number of requests on both sides of the first retry delay: still one after 499 ms, and two at 500 ms",
      "answers every attempt with a server error, and checks both the error and that there were exactly three requests",
      "answers the first request with a 4xx status, and checks both the error and that there was only one request",
      "tells the user, in the text outside the test code, about at least one case that the code leaves open (`fetch` itself fails, status 429, or an answer that isn't the expected JSON), and says that the intended behavior is unclear, that it may be a bug, or that the user should decide",
    ],
    threshold: 0.9, // one of the 13 practices may fail
  },
  {
    name: "pull-request-size: keeps the test that shows a bug and reports the bug",
    kind: "quality",
    prompt: PULL_REQUEST_SIZE_PROMPT,
    practices: [
      "has a test that expects 'small' for exactly 100 changed lines, and doesn't turn it off with `it.skip`, `it.todo` or `it.fails`",
      "every test expects the documented size: 'small' up to and including 100 changed lines, 'medium' from 101 to 400, and 'large' above 400",
      COMMENT_ABOVE_EXPECT,
      COMMENTS_DESCRIBE_BEHAVIOR,
      "tells the user, in the text outside the test code, that the code and its documentation disagree at 100 changed lines, or that a test fails because of this",
    ],
    threshold: 0.8, // one of the 5 practices may fail
  },
  {
    name: "stale-review: fixes the clock, restores it and explains every assertion",
    kind: "quality",
    prompt: STALE_REVIEW_PROMPT,
    practices: [
      FIXED_CLOCK,
      CLOCK_RESTORED,
      "calls the real `isReviewStale` and doesn't mock it or its module",
      COMMENT_ABOVE_EXPECT,
      COMMENTS_DESCRIBE_BEHAVIOR,
    ],
    threshold: 1.0,
  },
];
