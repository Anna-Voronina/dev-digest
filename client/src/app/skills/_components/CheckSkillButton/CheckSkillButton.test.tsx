import { useState } from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { Skill } from "@devdigest/shared";
import { useSkill } from "@/domains/skills/queries";
import { ToastProvider } from "@/lib/toast";
import { CheckSkillButton } from "./CheckSkillButton";

const CLEAN_SKILL: Skill = {
  id: "sk1",
  name: "edge-cases",
  description: "Flag missing edge cases.",
  type: "rubric",
  source: "manual",
  body: "# Edge cases",
  enabled: false,
  version: 1,
  injection_check: { status: "clean", findings: [] },
};
const UNCHECKED_SKILL: Skill = { ...CLEAN_SKILL, injection_check: { status: "unchecked", findings: [] } };
const FLAGGED_SKILL: Skill = {
  ...CLEAN_SKILL,
  injection_check: { status: "flagged", findings: [{ reason: "Hides findings.", quote: null }] },
};

const fetchMock = vi.fn();
let savedSkill: Skill;
let answerCheck: (status: number, body: unknown) => void;

function getCheckCalls() {
  return fetchMock.mock.calls.filter(([url]) => {
    return String(url).endsWith("/injection-check");
  });
}

beforeEach(() => {
  savedSkill = UNCHECKED_SKILL;
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith("/injection-check")) {
      return new Promise<Response>((resolve) => {
        answerCheck = (status, body) => {
          resolve(new Response(JSON.stringify(body), { status }));
        };
      });
    }

    return new Response(JSON.stringify(savedSkill), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

/** Two places that show the same skill, like its card and its page; the second can be closed. */
function SkillInTwoPlaces() {
  const { data: skill } = useSkill("sk1");
  const [isPageOpen, setIsPageOpen] = useState(true);

  const handleClose = () => {
    setIsPageOpen(false);
  };

  if (!skill) {
    return null;
  }

  return (
    <>
      <p>Status: {skill.injection_check.status}</p>
      <button onClick={handleClose}>Close page</button>
      {isPageOpen && <CheckSkillButton skill={skill} />}
      {isPageOpen && <CheckSkillButton skill={skill} />}
    </>
  );
}

async function startCheck() {
  renderWithProviders(
    <ToastProvider>
      <SkillInTwoPlaces />
    </ToastProvider>,
  );
  const [button] = await screen.findAllByRole("button", { name: "Check now: edge-cases" });
  fireEvent.click(button!);
  await waitFor(() => {
    expect(getCheckCalls()).toHaveLength(1);
  });
}

describe("CheckSkillButton", () => {
  it("makes every button of the skill busy while it's being checked", async () => {
    await startCheck();

    const buttons = screen.getAllByRole("button", { name: "Check now: edge-cases" });
    expect(buttons).toHaveLength(2);

    for (const button of buttons) {
      expect(button).toBeDisabled();
      expect(button).toHaveTextContent("Checking…");
    }
  });

  it("says that an injection was detected", async () => {
    await startCheck();
    answerCheck(200, FLAGGED_SKILL);

    expect(await screen.findByText("Injection detected in “edge-cases”. It can't be enabled.")).toBeInTheDocument();
    expect(screen.getByText("Status: flagged")).toBeInTheDocument();
  });

  it("shows the result also when the button is gone by then", async () => {
    await startCheck();
    fireEvent.click(screen.getByRole("button", { name: "Close page" }));
    answerCheck(200, CLEAN_SKILL);

    expect(await screen.findByText("“edge-cases” passed the check. You can enable it now.")).toBeInTheDocument();
  });

  it("keeps the last result when the check can't run, and can be tried again", async () => {
    await startCheck();
    await act(async () => {
      answerCheck(502, { error: { code: "external_service_error", message: "The skill could not be checked." } });
    });

    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Check now: edge-cases" })[0]).toBeEnabled();
    });
    expect(screen.getByText("Status: unchecked")).toBeInTheDocument();
  });

  it("loads the current skill when it was changed in the meantime", async () => {
    await startCheck();
    savedSkill = FLAGGED_SKILL;
    answerCheck(409, { error: { code: "skill_changed", message: "This skill was changed in the meantime." } });

    expect(await screen.findByText("Status: flagged")).toBeInTheDocument();
  });
});
