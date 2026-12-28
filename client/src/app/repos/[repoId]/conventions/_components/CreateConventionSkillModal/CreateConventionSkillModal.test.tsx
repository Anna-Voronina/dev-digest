import { useState } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { ConventionCandidate } from "@devdigest/shared";
import { CONVENTION_SKILL_DESCRIPTION } from "@/domains/conventions/constants";
import { notify } from "@/lib/toast";
import { CreateConventionSkillModal } from "./CreateConventionSkillModal";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
}));

function buildConvention(id: string, overrides: Partial<ConventionCandidate> = {}): ConventionCandidate {
  return {
    id,
    rule: `Rule ${id}`,
    category: "api layer",
    evidence_path: "src/api.ts",
    evidence_snippet: `call(${id});`,
    evidence_start_line: 1,
    evidence_end_line: 2,
    evidence_commit_sha: null,
    confidence: 0.5,
    status: "accepted",
    ...overrides,
  };
}

const CONVENTIONS = [
  buildConvention("a"),
  buildConvention("b"),
  buildConvention("c", { status: "pending", evidence_path: "src/pending.ts" }),
  buildConvention("d", { status: "rejected", evidence_path: "src/rejected.ts" }),
];

const fetchMock = vi.fn();

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  push.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubCreate(status = 201) {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    const body = status === 201 ? { id: "sk9", version: 1, ...JSON.parse(String(init?.body)) } : { error: { code: "internal", message: "Boom" } };

    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderModal(onClose = vi.fn()) {
  renderWithProviders(
    <CreateConventionSkillModal repoName="acme/payments-api" conventions={CONVENTIONS} onClose={onClose} />,
  );

  return onClose;
}

describe("CreateConventionSkillModal", () => {
  it("starts with the accepted conventions, type convention and switched off", () => {
    renderModal();

    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("repo-conventions");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(CONVENTION_SKILL_DESCRIPTION);
    expect(screen.getByRole("combobox", { name: "Type" })).toHaveValue("convention");
    expect(screen.getByRole("switch", { name: "Enabled" })).not.toBeChecked();

    const body = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Skill body" }).value;
    expect(body).toContain("Rule a");
    expect(body).toContain("Rule b");
    expect(body).not.toContain("Rule c");
    expect(body).not.toContain("Rule d");
  });

  it("moves the focus to the name on opening, and back to the opening button on closing", () => {
    function Opener() {
      const [isOpen, setIsOpen] = useState(false);

      return (
        <>
          <button onClick={() => setIsOpen(true)}>Open</button>
          {isOpen && (
            <CreateConventionSkillModal
              repoName="acme/payments-api"
              conventions={CONVENTIONS}
              onClose={() => setIsOpen(false)}
            />
          )}
        </>
      );
    }
    renderWithProviders(<Opener />);
    const opener = screen.getByRole("button", { name: "Open" });

    opener.focus();
    fireEvent.click(opener);
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(opener).toHaveFocus();
  });

  it("saves the edited text as an extracted skill, says so, and opens it", async () => {
    stubCreate();
    const showSuccess = vi.spyOn(notify, "success");
    const onClose = renderModal();

    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "house-rules" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Skill body" }), { target: { value: "# Edited" } });
    fireEvent.click(screen.getByRole("switch", { name: "Enabled" }));
    fireEvent.click(screen.getByRole("button", { name: "Create skill" }));

    await waitFor(() => {
      expect(push).toHaveBeenCalledWith("/skills/sk9?tab=config");
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    expect(url).toMatch(/\/skills$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      name: "house-rules",
      description: CONVENTION_SKILL_DESCRIPTION,
      type: "convention",
      body: "# Edited",
      source: "extracted",
      enabled: true,
      evidence_files: ["src/api.ts"],
    });
    expect(showSuccess).toHaveBeenCalledWith('Skill "house-rules" created.');
    expect(onClose).toHaveBeenCalled();
  });

  it("shows field errors and sends nothing when the form is invalid", async () => {
    stubCreate();
    renderModal();

    fireEvent.change(screen.getByRole("textbox", { name: "Skill body" }), { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Create skill" }));

    expect(screen.getByRole("textbox", { name: "Skill body" })).toHaveAccessibleDescription("Enter the skill body.");

    // Fix the form and save: only this request may have been sent.
    fireEvent.change(screen.getByRole("textbox", { name: "Skill body" }), { target: { value: "# Fixed" } });
    fireEvent.click(await screen.findByRole("button", { name: "Create skill" }));
    await waitFor(() => {
      expect(push).toHaveBeenCalled();
    });
    expect(
      fetchMock.mock.calls.map(([, init]) => {
        return JSON.parse(String((init as RequestInit).body)).body;
      }),
    ).toEqual(["# Fixed"]);
  });

  it("stays open with the text when saving fails", async () => {
    stubCreate(500);
    const onClose = renderModal();

    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "house-rules" } });
    fireEvent.click(screen.getByRole("button", { name: "Create skill" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Create skill" })).toBeEnabled();
    });
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("house-rules");
    expect(onClose).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});
