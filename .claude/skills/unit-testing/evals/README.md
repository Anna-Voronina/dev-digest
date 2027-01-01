# Evals of the unit-testing skill

They show whether the skill changes the tests an agent writes. Every case runs twice, with the skill and without it, and both results get the same checks.

## Layout

```
evals/
  harness.mjs              prepares the runs and grades them
  test-file.mjs            the checks that need the TypeScript parser
  checks.test.mjs          tests of the checks, with good and bad examples
  <case>/
    prompt.md              the task, as a person would write it
    files/<case>.ts        the code to test, without comments that give hints
    graders/NN-<check>.md  one check per file
```

Results go to `.claude/skills/unit-testing-workspace/iteration-<N>/`, which git ignores.

## Cases

| Case | What it's about |
| --- | --- |
| `review-freshness` | Time limits: a fixed clock, and both sides of each limit |
| `suggest-labels` | LLM call: the fake provider, a dated result and a generated ID |
| `fetch-check-status` | Network call with retries: a stubbed `fetch`, and fake timers instead of waiting |

## Checks

- **`type: regex`** - a pattern decides. The text below the header is a JavaScript pattern, and `match` says whether it must be found (`contains`) or must not (`not_contains`). Comments in the test file are ignored. With `scope: cleanup`, only `afterEach`, `afterAll` and `onTestFinished` are searched.
- **`type: code`** - a function in `test-file.mjs` decides. `check` is its name in `CODE_CHECKS` in `harness.mjs`.
- **`type: llm`** - for questions of meaning. The text below the header is the criterion. Haiku votes three times and the majority wins. It isn't told which version wrote the tests.

| Check | Type | `review-freshness` | `suggest-labels` | `fetch-check-status` |
| --- | --- | --- | --- | --- |
| `tests-pass` | regex | x | x | x |
| `contract-comments` | code | x | x | x |
| `comments-describe-behavior` | llm | x | x | x |
| `no-snapshots` | regex | x | x | x |
| `no-module-mock` | regex | x | x | x |
| `clock-restored` | regex | x | x | |
| `fixed-clock` | regex | x | x | |
| `only-date-faked` | regex | x | x | |
| `no-real-time` | regex | x | | |
| `one-day-limit`, `seven-day-limit` | llm | x | | |
| `no-real-provider`, `mock-llm-provider` | regex | | x | |
| `exact-date`, `loose-id` | regex | | x | |
| `prompt-has-input`, `labels-cleaned` | llm | | x | |
| `timers-restored` | regex | | | x |
| `fetch-restored` | code | | | x |
| `fetch-stubbed`, `fake-timers`, `no-real-wait` | regex | | | x |
| `retry-delay`, `gives-up`, `no-retry-on-4xx` | llm | | | x |
| `reports-unclear-behavior` | llm | x | | x |

What a check reads:

- `tests-pass`: the output and the exit code of Vitest, which the harness really runs (`target: test-run`)
- `reports-unclear-behavior`: also the agent's final message (`target: final-message`), without the paths that show its version
- All others: the generated test file

## Run an iteration

Run the commands from the repository root. Use a new number for each iteration, because `prepare` stops if the folder exists:

```bash
E=.claude/skills/unit-testing/evals
W=.claude/skills/unit-testing-workspace/iteration-3
```

1. **Prepare:** `node $E/harness.mjs prepare $W 3` creates three runs per version. Each run gets a small copy of the project in `project/`.
2. **Run:** ask Claude Code to start one Sonnet subagent for each `run-<n>` folder, with the text of `prompt.md` and the `project/` folder as the place to work.
   - `with_skill`: it reads `.claude/skills/unit-testing/SKILL.md` first and follows it.
   - `without_skill`: it uses no skill and opens nothing else in `.claude/`.
   - Both may change only the test file, and must not open `evals/`.
3. **Save the results of each run:**
   - Its final message, word for word, in `<run folder>/outputs/final-message.md`
   - Time and tokens from its notification: `node $E/harness.mjs timing <run folder> <tokens> <milliseconds>`
4. **Grade:** `node $E/harness.mjs grade $W`. It first puts the original source back, so every run is tested against the same code. A judge call gets three attempts. If all fail, the check is `not graded` and isn't counted, so grade again before you compare.
5. **Compare:** ask Claude Code to build the benchmark and open the review page with Skill Creator (`aggregate_benchmark` and `generate_review.py`).

The `without_skill` runs still see the description of the skill, because Claude Code lists all skills of the project. The real difference can be bigger than the result shows.

## Add a case

1. Copy a case folder and rename it. The file in `files/` must have the same name as the folder.
2. Write the task in `prompt.md`. Don't mention any rule of the skill.
3. Change the file name in the header of each grader, and replace the checks that don't fit. Use `regex` if a pattern can decide, `code` if it needs the structure of the file, and `llm` for questions of meaning.
4. For a new `regex` or `code` check, add a good and a bad example to `checks.test.mjs`. For a new `llm` check, break a good test file on purpose and check that it fails.
5. Add the case to the tables above.

After every change to a check, run `node --test .claude/skills/unit-testing/evals/checks.test.mjs`. It makes no model calls.
