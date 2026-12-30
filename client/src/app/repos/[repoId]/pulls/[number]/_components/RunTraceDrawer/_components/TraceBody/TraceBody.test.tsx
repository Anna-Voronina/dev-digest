import { describe, it, expect, afterEach } from "vitest";
import { screen, cleanup, fireEvent, within } from "@testing-library/react";
import { getMessage, renderWithProviders } from "@/test/render";
import type { RunTrace } from "@devdigest/shared";
import { TraceBody } from "./TraceBody";

afterEach(cleanup);

const TRACE: RunTrace = {
  config: { agent: "Test Quality Reviewer", version: "1", provider: "openai", model: "gpt-4.1", pr: 7, source: "local" },
  stats: { duration_ms: 1000, tokens_in: 100, tokens_out: 10, cost_usd: 0.01, findings: 0, grounding: "0/0 passed" },
  prompt_assembly: {
    system: "You are a reviewer.",
    skills: "### uncovered-branches\n...\n### edge-cases\n...",
    skill_blocks: [
      { name: "uncovered-branches", version: 2, text: "a".repeat(400) },
      { name: "edge-cases", version: 1, text: "b".repeat(80) },
    ],
    memory: null,
    specs: null,
    user: "Review PR #7",
  },
  tool_calls: [],
  raw_output: "",
  memory_pulled: [],
  specs_read: [],
  log: [],
};

function openPromptAssembly() {
  fireEvent.click(screen.getByText("Prompt assembly"));
}

describe("TraceBody prompt assembly", () => {
  it("shows one block per skill with its version and token estimate", () => {
    renderWithProviders(<TraceBody trace={TRACE} findings={[]} />);
    openPromptAssembly();

    expect(screen.getByText("Skill · uncovered-branches v2 · ~100 tokens")).toBeInTheDocument();
    expect(screen.getByText("Skill · edge-cases v1 · ~20 tokens")).toBeInTheDocument();
    expect(screen.queryByText("Skills (dynamic)")).not.toBeInTheDocument();
  });

  it("falls back to the combined skills block for older traces", () => {
    const olderTrace: RunTrace = {
      ...TRACE,
      prompt_assembly: { ...TRACE.prompt_assembly, skill_blocks: null },
    };
    renderWithProviders(<TraceBody trace={olderTrace} findings={[]} />);
    openPromptAssembly();

    expect(screen.getByText("Skills (dynamic)")).toBeInTheDocument();
    expect(screen.queryByText(/^Skill · /)).not.toBeInTheDocument();
  });

  it("shows no skills block when the run used no skills", () => {
    const noSkillsTrace: RunTrace = {
      ...TRACE,
      prompt_assembly: { ...TRACE.prompt_assembly, skills: null, skill_blocks: null },
    };
    renderWithProviders(<TraceBody trace={noSkillsTrace} findings={[]} />);
    openPromptAssembly();

    expect(screen.queryByText("Skills (dynamic)")).not.toBeInTheDocument();
  });

  it("shows the intent that went into the prompt, and no block without one", () => {
    const intentTrace: RunTrace = {
      ...TRACE,
      prompt_assembly: { ...TRACE.prompt_assembly, intent: "Summary: stop abuse" },
    };
    renderWithProviders(<TraceBody trace={intentTrace} findings={[]} />);
    openPromptAssembly();
    const label = getMessage("runs.trace.prompt.intent");

    fireEvent.click(screen.getByText(label));
    expect(screen.getByText("Summary: stop abuse")).toBeInTheDocument();
    cleanup();

    renderWithProviders(
      <TraceBody trace={{ ...TRACE, prompt_assembly: { ...TRACE.prompt_assembly, intent: null } }} findings={[]} />,
    );
    openPromptAssembly();

    expect(screen.queryByText(label)).not.toBeInTheDocument();
  });
});

describe("TraceBody project documents", () => {
  const SENT_TRACE: RunTrace = {
    ...TRACE,
    specs_read: ["docs/own.md", "docs/skill.md", "docs/skills.md", "docs/both.md"],
    documents_sent: [
      { path: "docs/own.md", tokens: 12, from_agent: true, skills: [] },
      { path: "docs/skill.md", tokens: 1234, from_agent: false, skills: ["one"] },
      { path: "docs/skills.md", tokens: 2, from_agent: false, skills: ["one", "two"] },
      { path: "docs/both.md", tokens: 3, from_agent: true, skills: ["one"] },
    ],
    documents_skipped: [
      { path: "docs/gone.md", reason: "missing" },
      { path: "docs/big.md", reason: "too_large" },
      { path: "docs/blank.md", reason: "empty" },
    ],
    prompt_assembly: {
      ...TRACE.prompt_assembly,
      specs: "COMBINED TEXT",
      document_blocks: [
        { path: "docs/own.md", tokens: 12, text: "Document: docs/own.md\n\nOWN TEXT\nsecond line" },
        { path: "docs/skill.md", tokens: 1234, text: "Document: docs/skill.md\n\nSKILL TEXT" },
      ],
    },
  };

  /** The entry of a document in one of the lists, as one line of text. */
  function readEntry(path: string): string {
    const entry = screen.getAllByRole("listitem").find((item) => {
      return item.textContent?.startsWith(path);
    });

    return entry?.textContent ?? "";
  }

  it("lists the sent documents in prompt order with tokens and origin, and the skipped ones apart", () => {
    renderWithProviders(<TraceBody trace={SENT_TRACE} findings={[]} />);

    expect(screen.getByText("Specs read")).toBeInTheDocument();
    expect(screen.getByText("Specs skipped")).toBeInTheDocument();
    const [sentList, skippedList] = screen.getAllByRole("list");
    expect(within(sentList!).getAllByRole("listitem")).toHaveLength(4);
    expect(within(skippedList!).getAllByRole("listitem")).toHaveLength(3);
    expect(readEntry("docs/own.md")).toBe("docs/own.md~12 tokensfrom the agent");
    expect(readEntry("docs/skill.md")).toBe("docs/skill.md~1,234 tokensfrom skill one");
    expect(readEntry("docs/skills.md")).toBe("docs/skills.md~2 tokensfrom skills one, two");
    expect(readEntry("docs/both.md")).toBe("docs/both.md~3 tokensfrom the agent and skill one");
    expect(readEntry("docs/gone.md")).toBe("docs/gone.mdmissing");
    expect(readEntry("docs/big.md")).toBe("docs/big.mdtoo large");
    expect(readEntry("docs/blank.md")).toBe("docs/blank.mdempty");
  });

  it("shows one block per sent document with its full text to open and search", () => {
    renderWithProviders(<TraceBody trace={SENT_TRACE} findings={[]} />);
    openPromptAssembly();
    const label = "Project context — attached specs (untrusted) · docs/own.md · ~12 tokens";

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(
      screen.getByText("Project context — attached specs (untrusted) · docs/skill.md · ~1,234 tokens"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Project context (dynamic)")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(label));
    expect(screen.getByText(/OWN TEXT/)).toHaveTextContent("Document: docs/own.md OWN TEXT second line");

    const block = screen.getByText(label).parentElement!;
    fireEvent.click(within(block).getByRole("button", { name: "Open fullscreen" }));
    fireEvent.change(screen.getByPlaceholderText("Search in this block…"), { target: { value: "second" } });

    expect(within(screen.getByRole("dialog")).getByText("second")).toBeInTheDocument();
    expect(within(screen.getByRole("dialog")).queryByText(/OWN TEXT/)).not.toBeInTheDocument();
  });

  it("shows the lists of a failed run without any block", () => {
    const failed: RunTrace = {
      ...SENT_TRACE,
      prompt_assembly: { ...TRACE.prompt_assembly, specs: null, document_blocks: null },
    };
    renderWithProviders(<TraceBody trace={failed} findings={[]} />);
    openPromptAssembly();

    expect(readEntry("docs/own.md")).toBe("docs/own.md~12 tokensfrom the agent");
    expect(readEntry("docs/gone.md")).toBe("docs/gone.mdmissing");
    expect(screen.queryByText(/^Project context/)).not.toBeInTheDocument();
  });

  it("shows none for a trace from before this feature, without a project context block", () => {
    renderWithProviders(<TraceBody trace={TRACE} findings={[]} />);
    openPromptAssembly();

    expect(screen.getByText("Specs read").parentElement).toHaveTextContent("none");
    expect(screen.queryByText("Specs skipped")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Project context/)).not.toBeInTheDocument();
  });
});
