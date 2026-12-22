import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import type { ConventionCandidate } from "@devdigest/shared";
import { ConventionCard } from "./ConventionCard";

const CONVENTION: ConventionCandidate = {
  id: "c1",
  rule: "Always use async/await",
  category: "async",
  evidence_path: "src/api/users.ts",
  evidence_snippet: "const user = await db.users.find(id);\nreturn user;",
  evidence_start_line: 23,
  evidence_end_line: 24,
  evidence_commit_sha: "a1b2c3d4e5f6",
  confidence: 0.354,
  status: "pending",
};

const fetchMock = vi.fn();

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

function stubUpdate(status = 200) {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
    const patch = JSON.parse(String(init?.body));
    const body = status === 200 ? { ...CONVENTION, ...patch } : { error: { code: "internal", message: "Boom" } };

    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fetchMock);
}

function getSentPatch(): unknown {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];

  expect(url).toMatch(/\/conventions\/c1$/);
  expect(init.method).toBe("PUT");

  return JSON.parse(String(init.body));
}

function getSentPatches(): unknown[] {
  return fetchMock.mock.calls.map(([, init]) => {
    return JSON.parse(String((init as RequestInit).body));
  });
}

function getRuleField() {
  return screen.getByRole("textbox", { name: "Convention rule" });
}

describe("ConventionCard", () => {
  it("shows the rule, category, evidence with lines, a GitHub link to them, and confidence", () => {
    renderWithProviders(<ConventionCard repoId="r1" convention={CONVENTION} repoFullName="acme/payments-api" />);

    expect(screen.getByRole("article", { name: "Always use async/await" })).toBeInTheDocument();
    expect(screen.getByText("async")).toBeInTheDocument();
    expect(screen.getByText("src/api/users.ts:23-24")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Code from src/api/users.ts:23-24" })).toHaveTextContent(
      "const user = await db.users.find(id); return user;",
    );
    expect(screen.getByText("35% confidence")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();

    const githubLink = screen.getByRole("link", { name: "Open src/api/users.ts:23-24 on GitHub" });
    expect(githubLink).toHaveAttribute(
      "href",
      "https://github.com/acme/payments-api/blob/a1b2c3d4e5f6/src/api/users.ts#L23-L24",
    );
    expect(githubLink).toHaveAttribute("target", "_blank");
    expect(githubLink).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows no GitHub link without the scanned commit or the repo name", () => {
    renderWithProviders(
      <ConventionCard repoId="r1" convention={{ ...CONVENTION, evidence_commit_sha: null }} repoFullName="acme/payments-api" />,
    );
    expect(screen.queryByRole("link", { name: /on GitHub/ })).not.toBeInTheDocument();
    cleanup();

    renderWithProviders(<ConventionCard repoId="r1" convention={CONVENTION} />);
    expect(screen.queryByRole("link", { name: /on GitHub/ })).not.toBeInTheDocument();
  });

  it.each([
    ["pending", "Not decided yet", null, null],
    ["accepted", "Accepted: goes into the skill you create", "Accepted", "Accept"],
    ["rejected", "Rejected: left out of the skill", "Rejected", "Reject"],
  ] as const)("shows a %s convention's status in the footer and badges", (status, footerText, badge, pressedButton) => {
    renderWithProviders(<ConventionCard repoId="r1" convention={{ ...CONVENTION, status }} />);

    expect(screen.getByText(footerText)).toBeInTheDocument();

    for (const otherBadge of ["Accepted", "Rejected"]) {
      if (otherBadge !== badge) {
        expect(screen.queryByText(otherBadge)).not.toBeInTheDocument();
      }
    }

    for (const buttonName of ["Accept", "Reject"]) {
      expect(screen.getByRole("button", { name: buttonName })).toHaveAttribute(
        "aria-pressed",
        String(buttonName === pressedButton),
      );
    }

    if (badge) {
      expect(screen.getByText(badge)).toBeInTheDocument();
    }
  });

  it.each([
    ["pending", "Accept", "accepted"],
    ["pending", "Reject", "rejected"],
    ["accepted", "Reject", "rejected"],
    ["accepted", "Accept", "pending"],
    ["rejected", "Reject", "pending"],
  ] as const)("from %s, a click on %s sends %s", async (status, buttonName, nextStatus) => {
    stubUpdate();
    renderWithProviders(<ConventionCard repoId="r1" convention={{ ...CONVENTION, status }} />);

    fireEvent.click(screen.getByRole("button", { name: buttonName }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(getSentPatch()).toEqual({ status: nextStatus });
  });

  it("sends one request when a decision is clicked twice", async () => {
    let answerFirstRequest: (response: Response) => void = () => {};
    stubUpdate();
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        answerFirstRequest = resolve;
      }),
    );
    renderWithProviders(<ConventionCard repoId="r1" convention={CONVENTION} />);

    const acceptButton = screen.getByRole("button", { name: "Accept" });
    fireEvent.click(acceptButton);
    await waitFor(() => {
      expect(acceptButton).toHaveAttribute("aria-disabled", "true");
    });
    fireEvent.click(acceptButton);

    // Requests go out a moment after a click: check once the first one is answered and an allowed one is sent.
    answerFirstRequest(new Response(JSON.stringify({ ...CONVENTION, status: "accepted" })));
    await waitFor(() => {
      expect(acceptButton).not.toHaveAttribute("aria-disabled");
    });
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() => {
      expect(getSentPatches()).toContainEqual({ status: "rejected" });
    });

    expect(getSentPatches()).toEqual([{ status: "accepted" }, { status: "rejected" }]);
  });

  it("saves an edited rule without touching the decision, and returns the focus", async () => {
    stubUpdate();
    renderWithProviders(<ConventionCard repoId="r1" convention={{ ...CONVENTION, status: "accepted" }} />);
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit rule" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
    expect(getRuleField()).toHaveFocus();
    expect(getRuleField()).toHaveValue("Always use async/await");

    fireEvent.change(getRuleField(), { target: { value: "  Use async/await\nin services " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    });
    expect(getSentPatch()).toEqual({ rule: "Use async/await in services" });
    expect(screen.getByRole("button", { name: "Edit rule" })).toHaveFocus();
  });

  it("can't save an empty rule, and sends nothing for an unchanged or cancelled edit", async () => {
    stubUpdate();
    renderWithProviders(<ConventionCard repoId="r1" convention={CONVENTION} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit rule" }));
    fireEvent.change(getRuleField(), { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.keyDown(getRuleField(), { key: "Escape" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Always use async/await" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit rule" }));
    fireEvent.keyDown(getRuleField(), { key: "Enter", ctrlKey: true });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    // An allowed request, so a wrong earlier one has had time to show up.
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => {
      expect(getSentPatches()).toContainEqual({ status: "accepted" });
    });
    expect(getSentPatches()).toEqual([{ status: "accepted" }]);
  });

  it("keeps the rule editable but not savable while a decision is saving", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReturnValue(new Promise(() => {}));
    renderWithProviders(<ConventionCard repoId="r1" convention={CONVENTION} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit rule" }));
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Accept" })).toHaveAttribute("aria-disabled", "true");
    });

    expect(getRuleField()).not.toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Saving…" })).not.toBeInTheDocument();
  });

  it("keeps the editor open with the text when saving fails", async () => {
    stubUpdate(500);
    renderWithProviders(<ConventionCard repoId="r1" convention={CONVENTION} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit rule" }));
    fireEvent.change(getRuleField(), { target: { value: "My better rule" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    });
    expect(getRuleField()).toHaveValue("My better rule");
  });

  it("shows 10 lines of a long snippet until asked for all, and copies all of it", async () => {
    const snippet = Array.from({ length: 13 }, (_, index) => {
      return `const value${index + 1} = ${index + 1};`;
    }).join("\n");
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    renderWithProviders(
      <ConventionCard repoId="r1" convention={{ ...CONVENTION, evidence_snippet: snippet, evidence_end_line: 35 }} />,
    );

    const code = screen.getByRole("region", { name: "Code from src/api/users.ts:23-35" });
    expect(code).toHaveTextContent("const value10 = 10;");
    expect(code).not.toHaveTextContent("const value11 = 11;");
    expect(screen.getByText("Showing 10 of 13 lines")).toBeInTheDocument();

    const toggle = screen.getByRole("button", { name: "Show all 13 lines" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);

    expect(code).toHaveTextContent("const value13 = 13;");
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await screen.findByRole("button", { name: "Copied" });
    expect(writeText).toHaveBeenCalledWith(snippet);
  });
});
