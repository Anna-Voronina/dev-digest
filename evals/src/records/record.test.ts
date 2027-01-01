import { describe, expect, test } from "vitest";
import type { Result } from "../runtime/run-claude.js";
import type { Verdict } from "../scoring/llm-judge.js";
import { getOutcome } from "./record.js";

const RESULT: Result = {
  text: "",
  toolsUsed: [],
  subagents: [],
  skillsInvoked: [],
  filesRead: [],
  numTurns: 1,
  isError: false,
  metrics: { durationMs: 0, inputTokens: 0, outputTokens: 0, toolCallCount: 0 },
};

function createVerdict(score: number): Verdict {
  return { results: [], passed: 0, total: 1, score };
}

describe("getOutcome", () => {
  test("a workflow case fails when its expectations fail, even if the session had no error", () => {
    // A session that ends normally without using the expected skill is a failed case.
    expect(getOutcome({ result: RESULT, passed: false })).toBe(false);
    expect(getOutcome({ result: RESULT, passed: true })).toBe(true);
  });

  test("a quality case passes from its threshold on", () => {
    // The threshold itself is enough, and anything below it isn't.
    expect(getOutcome({ result: RESULT, verdict: createVerdict(0.8), threshold: 0.8 })).toBe(true);
    expect(getOutcome({ result: RESULT, verdict: createVerdict(0.79), threshold: 0.8 })).toBe(false);
  });

  test("a missing required text fails the case, because the judge is skipped", () => {
    // Without every required text there is no verdict, and the case can't pass.
    expect(getOutcome({ result: RESULT, grounded: 0.5, threshold: 0.8 })).toBe(false);
  });

  test("without any check, a case passes only if the session had no error", () => {
    // Nothing else says whether the run worked.
    expect(getOutcome({ result: RESULT })).toBe(true);
    expect(getOutcome({ result: { ...RESULT, isError: true } })).toBe(false);
  });
});
