---
name: unit-testing
description: "Rules for regular unit tests in `*.test.ts` files with Vitest: a fixed clock, cleanup after each test, mocks only at input/output boundaries, a fake LLM provider, no snapshots of dynamic output, and a comment with the expected behavior before each assertion. Use when writing, changing or reviewing a `*.test.ts` file. Not for `*.it.test.ts`, `*.test.tsx` or e2e flows."
---

# Unit testing

Rules for regular `*.test.ts` files. Integration tests (`*.it.test.ts`), component tests (`*.test.tsx`) and e2e flows are out of scope.

## 1. Fixed clock

No result may depend on today's date, a random value or a real wait.

- **Set the date:** pass `now` if the code accepts it. Otherwise fix only the date with `vi.setSystemTime(NOW)`.
- **Build test dates from one `NOW` constant.** Never call `Date.now()`, `new Date()` without an argument or `Math.random()` in a test.
- **Fake all timers** with `vi.useFakeTimers()` only when the code waits, retries or times out. Move them with `await vi.advanceTimersByTimeAsync(ms)`, never with a real sleep.
- **Don't call `vi.useFakeTimers()` after `vi.setSystemTime()`:** Vitest throws an error. In tests that need both, use only `vi.useFakeTimers({ now: NOW })`. If `beforeEach` already set the date, call `vi.useRealTimers()` first.
- **Test both sides of a time limit:** 1 ms before it and exactly at it.
- **Random values:** pass or stub a fixed value, or match it with `expect.any(String)`.

## 2. Cleanup after each test

- **Undo everything in `afterEach` or `onTestFinished`.** Cleanup at the end of the test body doesn't run when the test fails.
  - Timers and the date: `vi.useRealTimers()`
  - Spies: `vi.restoreAllMocks()`
  - Global stubs: `vi.unstubAllGlobals()`
  - Apps, servers and temp folders: close or delete them
- **Use `afterAll` only** for what `beforeAll` opened.
- **No shared state.** Each test passes alone and in any order.

## 3. Mock only input/output boundaries

- **Mock** the network, the database, outside services such as GitHub, and model calls.
- **Keep real** the code under test, its helpers and other pure logic. Real files and git are fine in a temp folder that the test creates.
- **Choose the first way that works:**
  1. Pass a fake as a parameter or constructor dependency. For adapters, use the ones in `server/src/adapters/mocks.ts`.
  2. Stub a global or a method: `vi.stubGlobal('fetch', ...)`, `vi.spyOn(...)`.
  3. Use `vi.mock()` only if neither works, such as for `wiring.ts` in a route test. It replaces the whole module, so it can hide the code you want to test.

## 4. Fake provider for LLMs

- **Never call a real model.** In `server/` and `reviewer-core/`, use `MockLLMProvider` from `server/src/adapters/mocks.ts`. It checks each structured answer against the schema.
- **For an error or another provider ID,** use `vi.spyOn` on it or a small stub typed as `LLMProvider`.
- **Check what our code does:** the parsed fields of the result, and that the prompt contains the input (`toContain`). Never check the whole prompt or how good the model's text is.

## 5. No snapshots of dynamic output

- **Never use `toMatchSnapshot()` or `toMatchInlineSnapshot()`** for model text, dates or generated IDs.
- **Check the fields that matter** with `toMatchObject()`. Use `expect.any(String)` for generated IDs, and compare dates with `NOW`.

## 6. Expected behavior comment directly above every assertion

- **Why:** the comment states the contract, so a reader can tell what was intended from what the code does today.
- **Describe the expected behavior,** not what the matcher does.
- **Put it directly above `expect`.** Nothing goes between them, not even a helper variable or a timer call.
- **One comment can cover several `expect` lines in a row** if they check the same behavior. After a new action, write a new comment.
- **A stored assertion needs its own comment too:** put it above `const failure = expect(...).rejects.toThrow(...)`, even if you await it later and more `expect` lines follow.
- **Before you finish, check the line above every `expect`,** including stored ones. If it isn't a comment or another `expect` of the same group, write the missing comment.

## 7. Report unclear behavior

- **Before you finish,** go through every input and every outside call of the code. Ask what should happen if a value is missing, malformed or out of range, or if the call fails.
- **The contract is unclear** if the code's types, names and docs don't answer that. Never assert the current behavior just to get a green test.
- **Name each case in your final message,** even in a short one: the input, what the code does today, and what the user has to decide.
- **Compare the code with its docs, names and types at every limit.** If they disagree, the test follows the docs. Name the disagreement in your final message, even if you can't run the tests.
- **Suspected bug:** keep the correct test red and report it.

## Example

`createSummary`, `isExpired` and `sendWithRetry` are made-up functions.

```ts
const NOW = new Date('2027-01-15T10:00:00Z');
const ONE_HOUR_MS = 60 * 60 * 1000;
const RETRY_DELAY_MS = 200;

beforeEach(() => {
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

it('creates a dated summary from the diff', async () => {
  const llm = new MockLLMProvider('openai', {
    structuredBySchema: { Summary: { title: 'Adds a retry' } },
  });

  const summary = await createSummary({ llm, diff: 'retry(3)' });

  // The summary has its own ID, the model's title and the moment it was requested.
  expect(summary).toMatchObject({
    id: expect.any(String),
    title: 'Adds a retry',
    createdAt: NOW.toISOString(),
  });

  // The model gets the diff it has to summarize.
  expect(JSON.stringify(llm.calls[0]?.req)).toContain('retry(3)');
});

it('expires a summary after one hour', () => {
  const summary = { createdAt: NOW.toISOString() };

  vi.setSystemTime(NOW.getTime() + ONE_HOUR_MS - 1);
  // Just before the limit, the summary is still valid.
  expect(isExpired(summary)).toBe(false);

  vi.setSystemTime(NOW.getTime() + ONE_HOUR_MS);
  // At the limit, it expires.
  expect(isExpired(summary)).toBe(true);
});

it('gives up after one retry', async () => {
  // The date is already fixed in beforeEach, so reset it before faking all timers.
  vi.useRealTimers();
  vi.useFakeTimers({ now: NOW });
  const send = vi.fn().mockRejectedValue(new Error('offline'));

  // After the retry fails too, the caller gets the original error.
  const failure = expect(sendWithRetry(send)).rejects.toThrow('offline');

  await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS - 1);
  // Just before the delay ends, there is no retry yet.
  expect(send).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(1);
  await failure;
  // At the end of the delay, it is sent once more.
  expect(send).toHaveBeenCalledTimes(2);
});
```
