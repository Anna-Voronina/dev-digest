import { afterEach, describe, expect, test, vi } from "vitest";
import { runContent } from "../runtime/dispatch.js";
import type { Result } from "../runtime/run-claude.js";
import { llmJudge } from "./llm-judge.js";

// The model call. Everything else in the judge is real.
vi.mock("../runtime/dispatch.js", () => ({ runContent: vi.fn() }));

const PRACTICES = ["fixes the clock", "restores the clock", "uses no snapshots"];

function createReply(text: string): Result {
  return {
    text,
    toolsUsed: [],
    subagents: [],
    skillsInvoked: [],
    filesRead: [],
    numTurns: 1,
    isError: false,
    metrics: { durationMs: 0, inputTokens: 0, outputTokens: 0, toolCallCount: 0 },
  };
}

function createVerdictReply(practices: string[], failed: string[] = []): Result {
  const results = practices.map((practice) => ({ practice, passed: !failed.includes(practice), evidence: "quote" }));

  return createReply(JSON.stringify({ results }));
}

const INCOMPLETE = createVerdictReply(PRACTICES.slice(0, 2));

afterEach(() => {
  vi.resetAllMocks();
});

describe("llmJudge", () => {
  test("scores a complete reply without a second call", async () => {
    vi.mocked(runContent).mockResolvedValueOnce(createVerdictReply(PRACTICES, ["uses no snapshots"]));

    const verdict = await llmJudge("output", PRACTICES);

    // The score is the share of all practices that passed.
    expect(verdict).toMatchObject({ passed: 2, total: 3, score: 2 / 3 });
    // A usable reply is paid for only once.
    expect(runContent).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["leaves out a practice", INCOMPLETE],
    ["repeats a practice", createVerdictReply([...PRACTICES, PRACTICES[0]])],
    ["repeats one practice instead of another", createVerdictReply([PRACTICES[0], PRACTICES[0], PRACTICES[1]])],
    ["has no results", createVerdictReply([])],
    ["isn't JSON", createReply("All practices pass.")],
  ])("asks again when the reply %s", async (_problem, reply) => {
    vi.mocked(runContent)
      .mockResolvedValueOnce(reply)
      .mockResolvedValueOnce(createVerdictReply(PRACTICES, ["fixes the clock"]));

    const verdict = await llmJudge("output", PRACTICES);

    // Only the second, complete reply counts.
    expect(verdict).toMatchObject({ passed: 2, total: 3 });
    // The second request says how many results are needed.
    expect(vi.mocked(runContent).mock.calls[1]?.[0]).toContain("exactly one result for each of the 3 practices");
  });

  test("fails when the second reply is incomplete too", async () => {
    vi.mocked(runContent).mockResolvedValue(INCOMPLETE);

    // Two passed practices out of three must never become a score of 100%.
    await expect(llmJudge("output", PRACTICES)).rejects.toThrow("2 results for 2 different practices instead of 3");
    // There is only one retry.
    expect(runContent).toHaveBeenCalledTimes(2);
  });
});
