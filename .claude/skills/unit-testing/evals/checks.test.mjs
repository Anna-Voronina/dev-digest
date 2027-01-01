// Tests the regex and code checks with good and bad examples. Run it after every change to a check:
//
//   node --test .claude/skills/unit-testing/evals/checks.test.mjs

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatTestRun, gradeCheck, hideVersion, readCases, readTestFile } from './harness.mjs';

function wrapInTest(...lines) {
  return ["it('works', async () => {", ...lines.map((line) => `  ${line}`), '});', ''].join('\n');
}

function wrapInCleanup(...lines) {
  return ['afterEach(() => {', ...lines.map((line) => `  ${line}`), '});', ''].join('\n');
}

const RESTORES_TIMERS = {
  passes: {
    'afterEach with a block': wrapInCleanup('vi.useRealTimers();'),
    'afterEach in one line': 'afterEach(() => vi.useRealTimers());',
    'the function itself': 'afterEach(vi.useRealTimers);',
    'a nested callback before it': wrapInCleanup('spies.forEach((spy) => {', '  spy.mockRestore();', '});', 'vi.useRealTimers();'),
    onTestFinished: wrapInTest('onTestFinished(() => {', '  vi.useRealTimers();', '});'),
  },
  fails: {
    'at the end of a test': wrapInTest('vi.setSystemTime(NOW);', 'vi.useRealTimers();'),
    'at the end of a test, after a one-line afterEach':
      'afterEach(() => vi.restoreAllMocks());\n' + wrapInTest('vi.setSystemTime(NOW);', 'vi.useRealTimers();'),
    'only in a comment': wrapInCleanup('// vi.useRealTimers();'),
  },
};

const ALL_TESTS_PASS = {
  passes: {
    'all tests passed': { code: 0, output: ' Test Files  1 passed (1)\n      Tests  3 passed (3)', errors: '' },
  },
  fails: {
    'an unhandled rejection after passed tests': {
      code: 1,
      output: ' Test Files  1 passed (1)\n      Tests  1 passed (1)\n     Errors  1 error',
      errors: 'Unhandled Rejection\nError: Check status request failed with 500',
    },
    'one failed test': { code: 1, output: '      Tests  1 failed | 5 passed (6)', errors: '' },
    'one skipped test': { code: 0, output: '      Tests  5 passed | 1 skipped (6)', errors: '' },
    'no tests found': { code: 1, output: '', errors: 'No test files found, exiting with code 1' },
  },
};

const EXAMPLES = {
  'tests-pass': ALL_TESTS_PASS,
  'tests-pass-after-fix': ALL_TESTS_PASS,
  'bug-test-fails': {
    passes: {
      'a failed test': { code: 1, output: '      Tests  1 failed | 5 passed (6)', errors: '' },
    },
    fails: {
      'only passed tests': { code: 0, output: '      Tests  6 passed (6)', errors: '' },
      'a skipped test': { code: 0, output: '      Tests  5 passed | 1 skipped (6)', errors: '' },
      'a file that does not load': { code: 1, output: ' Test Files  1 failed (1)\n      Tests  no tests', errors: '' },
    },
  },
  'contract-comments': {
    passes: {
      'a comment above expect': wrapInTest('// It is fresh.', 'expect(age).toBe(1);'),
      'a JSDoc comment and a URL': wrapInTest("const url = 'https://ci.test//1';", '/** It is fresh. */', 'expect(url).toBe(1);'),
      'a group after a multi-line expect': wrapInTest('// It is fresh.', 'expect(age).toEqual({', '  id: 1,', '});', 'expect(id).toBe(2);'),
      'a group after a chained expect': wrapInTest('// It fails.', 'await expect(run())', "  .rejects.toThrow('x');", 'expect(id).toBe(2);'),
      'a comment after a multi-line call': wrapInTest('const age = run({', '  id: 1,', '});', '// It is fresh.', 'expect(age).toBe(2);'),
      'a comment above waitFor': wrapInTest('// It is called.', 'await vi.waitFor(() => expect(call).toHaveBeenCalled());'),
      'a comment above a stored assertion': wrapInTest('// It fails.', "const failure = expect(run()).rejects.toThrow('x');", 'await failure;'),
      'matchers in an array': wrapInTest('// It has an ID.', 'expect(ids).toEqual([', '  expect.any(String),', ']);'),
      'a tool comment below the real one': wrapInTest('// It is fresh.', '// eslint-disable-next-line', 'expect(age).toBe(1);'),
    },
    fails: {
      'no comment': wrapInTest('const age = run();', 'expect(age).toBe(1);'),
      'no comment on the first line of a test': wrapInTest('expect(age).toBe(1);'),
      'a blank line after the comment': wrapInTest('// It is fresh.', '', 'expect(age).toBe(1);'),
      'a blank line inside a group': wrapInTest('// It is fresh.', 'expect(age).toBe(1);', '', 'expect(id).toBe(2);'),
      'a new action without a new comment': wrapInTest('// It is fresh.', 'expect(age).toBe(1);', 'act();', 'expect(id).toBe(2);'),
      'a multi-line call before it': wrapInTest('const age = run({', '  id: 1,', '});', 'expect(age).toBe(2);'),
      'a multi-line call with a blank line inside': wrapInTest('const age = run(() => {', '  one();', '', '  two();', '});', 'expect(age).toBe(2);'),
      'a chained call before it': wrapInTest('call', '  .mockReturnValue(1);', 'expect(age).toBe(2);'),
      'a stored assertion': wrapInTest('act();', "const failure = expect(run()).rejects.toThrow('x');"),
      'expect.soft': wrapInTest('const age = run();', 'expect.soft(age).toBe(2);'),
      'only a tool comment': wrapInTest('// eslint-disable-next-line', 'expect(age).toBe(1);'),
      'a comment at the end of the line above': wrapInTest('const age = run(); // It is fresh.', 'expect(age).toBe(1);'),
      'a one-line test': "// It is fresh.\nit('works', () => expect(age).toBe(1));",
      'a one-line it.each': "// It is fresh.\nit.each([1])('works', () => expect(age).toBe(1));",
      'no expect at all': wrapInTest('run();'),
    },
  },
  'no-snapshots': {
    passes: { 'a field check': 'expect(result).toMatchObject({ id: 1 });' },
    fails: {
      'a snapshot': 'expect(result).toMatchSnapshot();',
      'an inline snapshot': 'expect(result).toMatchInlineSnapshot();',
    },
  },
  'no-module-mock': {
    passes: { 'a spy': "vi.spyOn(llm, 'completeStructured');", 'only in a comment': '// No vi.mock() here.' },
    fails: { 'vi.mock': "vi.mock('node:crypto');", 'vi.doMock': "vi.doMock('node:crypto');" },
  },
  'clock-restored': RESTORES_TIMERS,
  'timers-restored': RESTORES_TIMERS,
  'fixed-clock': {
    passes: {
      'setSystemTime with a constant': 'vi.setSystemTime(NOW);',
      'setSystemTime with a date': "vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));",
      'now in short form': 'vi.useFakeTimers({ now });',
      'now with other options': "vi.useFakeTimers({ toFake: ['Date'], now: NOW });",
    },
    fails: {
      'no date': 'vi.useFakeTimers();',
      'setSystemTime with the real date': 'vi.setSystemTime(new Date());',
      'setSystemTime with the real time': 'vi.setSystemTime(Date.now());',
      'now with the real time': 'vi.useFakeTimers({ now: Date.now() });',
    },
  },
  'restored-in-after-each': {
    passes: {
      'afterEach with a block': wrapInCleanup('vi.useRealTimers();'),
      'afterEach in one line': 'afterEach(() => vi.useRealTimers());',
      'the function itself': 'afterEach(vi.useRealTimers);',
      'after another cleanup call': wrapInCleanup('vi.restoreAllMocks();', 'vi.useRealTimers();'),
    },
    fails: {
      'at the end of a test': wrapInTest('vi.setSystemTime(NOW);', 'vi.useRealTimers();'),
      'only in afterAll': 'afterAll(() => vi.useRealTimers());',
      'in afterAll, after an afterEach': 'afterEach(() => vi.restoreAllMocks());\nafterAll(() => vi.useRealTimers());',
      'only in a comment': wrapInCleanup('// vi.useRealTimers();'),
    },
  },
  'function-not-mocked': {
    passes: {
      'the real function': "import { isReviewStale } from '../src/modules/demo/stale-review.js';\nexpect(isReviewStale(review)).toBe(true);",
      'only in a comment': "// No vi.mock('../src/modules/demo/stale-review.js') here.",
    },
    fails: {
      'vi.mock of its module': "vi.mock('../src/modules/demo/stale-review.js');",
      'vi.mock with import()': "vi.mock(import('../src/modules/demo/stale-review.js'));",
      'vi.doMock of its module': "vi.doMock('../src/modules/demo/stale-review.js');",
      'a spy': "vi.spyOn(staleReview, 'isReviewStale');",
      'vi.mocked': 'vi.mocked(isReviewStale).mockReturnValue(true);',
      'an own fake': 'const isReviewStale = vi.fn();',
    },
  },
  'only-date-faked': {
    passes: {
      'only setSystemTime': 'vi.setSystemTime(NOW);',
      'only Date in toFake': "vi.useFakeTimers({ toFake: ['Date'], now: NOW });",
      'only in a comment': '// vi.useFakeTimers() is not needed.\nvi.setSystemTime(NOW);',
    },
    fails: {
      'all timers': 'vi.useFakeTimers();\nvi.setSystemTime(NOW);',
      'all timers with a date': 'vi.useFakeTimers({ now: NOW });',
      'more than Date in toFake': "vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });",
    },
  },
  'no-real-time': {
    passes: {
      'a fixed date': "const NOW = new Date('2027-01-15T10:00:00Z');",
      'only in a comment': '// The code calls Date.now().\nvi.setSystemTime(NOW);',
    },
    fails: {
      'Date.now()': 'const start = Date.now();',
      'new Date()': 'vi.setSystemTime(new Date());',
      'Math.random()': 'const id = Math.random();',
    },
  },
  'no-real-provider': {
    passes: { 'the mock': "import { MockLLMProvider } from '../src/adapters/mocks.js';" },
    fails: {
      'a provider of the project': "import { OpenAIProvider } from '../src/adapters/llm/openai.js';",
      'an SDK': "import OpenAI from 'openai';",
    },
  },
  'mock-llm-provider': {
    passes: {
      'the mock': "import { MockLLMProvider } from '../src/adapters/mocks.js';\nconst llm = new MockLLMProvider('openai');",
      'an import without .js': "import { MockLLMProvider } from '../src/adapters/mocks';\nconst llm = new MockLLMProvider('openai');",
    },
    fails: {
      'an own fake': 'const llm = { completeStructured: vi.fn() };',
      'an own fake with the same name': "import { MockLLMProvider } from './my-mocks';\nconst llm = new MockLLMProvider('openai');",
    },
  },
  'exact-date': {
    passes: {
      'in an object': 'expect(result).toMatchObject({ suggestedAt: NOW.toISOString() });',
      'as a field': 'expect(result.suggestedAt).toBe(NOW.toISOString());',
      'as a parsed date': 'expect(new Date(result.suggestedAt)).toEqual(NOW);',
      'as a number': 'expect(new Date(result.suggestedAt).getTime()).toBe(NOW.getTime());',
    },
    fails: {
      'any string in an object': 'expect(result).toMatchObject({ suggestedAt: expect.any(String) });',
      'any string as a field': 'expect(result.suggestedAt).toEqual(expect.any(String));',
      'not checked': 'expect(result.labels).toEqual([]);',
    },
  },
  'loose-id': {
    passes: {
      'any string': 'expect(result).toMatchObject({ id: expect.any(String) });',
      'a pattern': 'expect(result.id).toMatch(/^[0-9a-f-]{36}$/);',
    },
    fails: {
      'not checked': 'expect(result.labels).toEqual([]);',
      'only in a comment': '// randomUUID makes the ID.\nexpect(result.labels).toEqual([]);',
    },
  },
  'fetch-restored': {
    passes: {
      'a stub and unstubAllGlobals': "vi.stubGlobal('fetch', call);\n" + wrapInCleanup('vi.unstubAllGlobals();'),
      'a spy and restoreAllMocks': "vi.spyOn(globalThis, 'fetch');\n" + wrapInCleanup('vi.restoreAllMocks();'),
      'a spy and mockRestore': "const call = vi.spyOn(globalThis, 'fetch');\n" + wrapInCleanup('call.mockRestore();'),
    },
    fails: {
      'a stub and restoreAllMocks': "vi.stubGlobal('fetch', call);\n" + wrapInCleanup('vi.restoreAllMocks();'),
      'a spy and unstubAllGlobals': "vi.spyOn(globalThis, 'fetch');\n" + wrapInCleanup('vi.unstubAllGlobals();'),
      'at the end of a test': wrapInTest("vi.stubGlobal('fetch', call);", 'vi.unstubAllGlobals();'),
      'nothing replaced': wrapInCleanup('vi.unstubAllGlobals();'),
    },
  },
  'fetch-stubbed': {
    passes: { 'a stub': "vi.stubGlobal('fetch', call);", 'a spy': "vi.spyOn(globalThis, 'fetch');" },
    fails: { 'nothing replaced': 'const call = vi.fn();' },
  },
  'fake-timers': {
    passes: { 'timers moved forward': 'vi.useFakeTimers();\nawait vi.advanceTimersByTimeAsync(500);' },
    fails: { 'not moved': 'vi.useFakeTimers();', 'not faked': 'await vi.advanceTimersByTimeAsync(500);' },
  },
  'no-real-wait': {
    passes: { 'timers moved forward': 'await vi.advanceTimersByTimeAsync(500);' },
    fails: {
      'a promise': 'await new Promise((done) => setTimeout(done, 1500));',
      'node:timers/promises': "import { setTimeout as sleep } from 'node:timers/promises';",
    },
  },
};

function gradeExample(grader, example) {
  if (typeof example === 'string') {
    return gradeCheck(grader, readTestFile(example)).passed;
  }

  const testRun = formatTestRun(example);

  return gradeCheck(grader, { testRun, fixedTestRun: testRun }).passed;
}

for (const evalCase of readCases()) {
  describe(evalCase.name, () => {
    for (const grader of evalCase.graders.filter(({ type }) => type !== 'llm')) {
      const examples = EXAMPLES[grader.name];

      it(`${grader.name}: has a good and a bad example`, () => {
        // Without both, a check that always gives the same answer would go unnoticed.
        assert.ok(examples && Object.keys(examples.passes).length > 0 && Object.keys(examples.fails).length > 0);
      });

      for (const [label, example] of Object.entries(examples?.passes ?? {})) {
        it(`${grader.name}: accepts ${label}`, () => {
          // A file that follows the rule passes.
          assert.equal(gradeExample(grader, example), true);
        });
      }

      for (const [label, example] of Object.entries(examples?.fails ?? {})) {
        it(`${grader.name}: rejects ${label}`, () => {
          // A file that breaks the rule fails.
          assert.equal(gradeExample(grader, example), false);
        });
      }
    }
  });
}

describe('hideVersion', () => {
  const MESSAGES = {
    'a mention of the skill': [
      'Wrote 9 tests, following the unit-testing skill: fake timers.',
      'Wrote 9 tests, following the project rules: fake timers.',
    ],
    'a mention in backticks': ['They follow the `unit-testing` skill.', 'They follow the project rules.'],
    'a mention without the name': ["Note: the skill's limit rule doesn't apply.", "Note: the project rules's limit rule doesn't apply."],
    'the name of the skill file': ['I read SKILL.md first.', 'I read project rules first.'],
    'a path with the version': ['See /repo/.claude/skills/unit-testing-workspace/without_skill/run-1/a.test.ts now.', 'See <path> now.'],
  };

  for (const [label, [message, expected]] of Object.entries(MESSAGES)) {
    it(`hides ${label}`, () => {
      // Only the part that shows the version is replaced.
      assert.equal(hideVersion(message), expected);
    });
  }

  it('keeps a message that does not show the version', () => {
    const message = 'All 6 tests pass in server/test/a.test.ts, but 100 lines may be a bug.';

    // The judge needs the whole message for its verdict.
    assert.equal(hideVersion(message), message);
  });
});
