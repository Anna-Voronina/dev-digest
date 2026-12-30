import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ProjectDocument } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import {
  buildAgentAttachments,
  buildDocument,
  buildOverview,
  buildSkillAttachments,
  respondError,
  stubProjectApi,
  type IApiRequest,
} from "@/test/project-context";
import { ToastProvider } from "@/lib/toast";
import { AttachDialog } from "./AttachDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PATH = "docs/api.md";

function buildAttachments() {
  return {
    agents: [
      buildAgentAttachments("a1", "Holder", [PATH]),
      buildAgentAttachments("a2", "Heavy", ["docs/heavy.md"]),
      buildAgentAttachments("a3", "Inheritor", [], ["s1"]),
      buildAgentAttachments("a4", "Empty skill user", [], ["s2"]),
    ],
    skills: [buildSkillAttachments("s1", "deprecation-policy", [PATH]), buildSkillAttachments("s2", "naming")],
  };
}

function renderDialog(document: ProjectDocument, override?: (request: IApiRequest) => Response | Promise<Response> | undefined) {
  const api = stubProjectApi({
    overview: buildOverview([document, buildDocument("docs/heavy.md", { tokens: 3000 })]),
    attachments: buildAttachments(),
    override: override ?? null,
  });
  const onClose = vi.fn();
  renderWithProviders(
    <ToastProvider>
      <AttachDialog repoId="r1" document={document} onClose={onClose} />
    </ToastProvider>,
  );

  return { api, onClose };
}

const DOCUMENT = buildDocument(PATH, { tokens: 1200 });

function getRow(name: string): HTMLElement {
  return screen.getByRole("checkbox", { name }).closest("li")!;
}

function getCheckbox(name: string): HTMLElement {
  return screen.getByRole("checkbox", { name });
}

function getSave(): HTMLElement {
  return screen.getByRole("button", { name: "Save" });
}

async function waitForRows() {
  await screen.findByRole("checkbox", { name: "Holder" });
  // The totals need the list of documents too.
  await screen.findAllByText(/→/);
}

describe("AttachDialog", () => {
  it("checks who has the document and shows the totals of those the change concerns", async () => {
    renderDialog(DOCUMENT);
    await waitForRows();

    expect(screen.getByRole("dialog", { name: "Attach the document" })).toBeInTheDocument();
    expect(screen.getByText("Any agent using this skill inherits these documents.")).toBeInTheDocument();
    expect(getCheckbox("Holder")).toBeChecked();
    expect(getCheckbox("Heavy")).not.toBeChecked();
    expect(getCheckbox("deprecation-policy")).toBeChecked();
    expect(getCheckbox("naming")).not.toBeChecked();
    expect(getRow("Holder")).toHaveTextContent("≈ 1.2K → 1.2K tokens");
    expect(getRow("Inheritor")).toHaveTextContent("gets it from skill deprecation-policy");
    expect(getRow("Inheritor")).toHaveTextContent("≈ 1.2K → 1.2K tokens");
    expect(getRow("deprecation-policy")).toHaveTextContent("≈ 1.2K → 1.2K tokens");
    expect(getRow("Heavy")).not.toHaveTextContent("→");
    expect(getRow("Empty skill user")).not.toHaveTextContent("→");
    expect(getRow("naming")).not.toHaveTextContent("→");
    expect(getSave()).toBeDisabled();
  });

  it("follows the unsaved choices: totals, the warning above 4,000, and the skills an agent gets it from", async () => {
    renderDialog(DOCUMENT);
    await waitForRows();

    fireEvent.click(getCheckbox("Heavy"));

    expect(getRow("Heavy")).toHaveTextContent("≈ 3.0K → 4.2K tokens");
    expect(getRow("Heavy")).toHaveTextContent("over 4K soft cap");
    expect(getRow("Holder")).not.toHaveTextContent("over 4K soft cap");
    expect(getSave()).toBeEnabled();

    fireEvent.click(getCheckbox("Holder"));
    expect(getRow("Holder")).toHaveTextContent("≈ 1.2K → 0 tokens");

    fireEvent.click(getCheckbox("naming"));
    expect(getRow("naming")).toHaveTextContent("≈ 0 → 1.2K tokens");
    expect(getRow("Empty skill user")).toHaveTextContent("≈ 0 → 1.2K tokens");
    expect(getRow("Empty skill user")).toHaveTextContent("gets it from skill naming");

    fireEvent.click(getCheckbox("deprecation-policy"));
    expect(getRow("deprecation-policy")).toHaveTextContent("≈ 1.2K → 0 tokens");
    expect(getRow("Inheritor")).toHaveTextContent("≈ 1.2K → 0 tokens");
    expect(getRow("Inheritor")).not.toHaveTextContent("gets it from");

    // Back at the saved state, there is nothing to save.
    for (const name of ["Heavy", "Holder", "naming", "deprecation-policy"]) {
      fireEvent.click(getCheckbox(name));
    }
    expect(getSave()).toBeDisabled();
  });

  it("sends only what differs, and closes after saving", async () => {
    const { api, onClose } = renderDialog(DOCUMENT);
    await waitForRows();
    fireEvent.click(getCheckbox("Heavy"));
    fireEvent.click(getCheckbox("Holder"));
    fireEvent.click(getCheckbox("naming"));

    fireEvent.click(getSave());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const sent = api.requests.find((request) => request.method === "POST")!;
    expect(sent.path).toBe("/repos/r1/attachments/changes");
    expect(sent.body).toEqual({
      path: PATH,
      attach: { agent_ids: ["a2"], skill_ids: ["s2"] },
      detach: { agent_ids: ["a1"], skill_ids: [] },
    });
  });

  it("stays open with the choices and an error when saving fails", async () => {
    const { onClose } = renderDialog(DOCUMENT, (request) => {
      return request.method === "POST" ? respondError('"docs/api.md" can\'t be attached: it is empty.', 400) : undefined;
    });
    await waitForRows();
    fireEvent.click(getCheckbox("Heavy"));

    fireEvent.click(getSave());

    expect(await screen.findByRole("alert")).toHaveTextContent("it is empty");
    expect(getCheckbox("Heavy")).toBeChecked();
    expect(onClose).not.toHaveBeenCalled();
    expect(getSave()).toBeEnabled();
  });

  function refuseSaves(request: IApiRequest) {
    return request.method === "POST" ? respondError('"docs/api.md" can\'t be attached: it is empty.', 400) : undefined;
  }

  it("drops the error once the choices are undone, and a different choice doesn't bring it back", async () => {
    renderDialog(DOCUMENT, refuseSaves);
    await waitForRows();
    fireEvent.click(getCheckbox("Heavy"));
    fireEvent.click(getSave());
    expect(await screen.findByRole("alert")).toHaveTextContent("it is empty");

    fireEvent.click(getCheckbox("Heavy"));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(getSave()).toBeDisabled();

    fireEvent.click(getCheckbox("naming"));

    expect(getSave()).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the error while a choice is left, also after another choice", async () => {
    renderDialog(DOCUMENT, refuseSaves);
    await waitForRows();
    fireEvent.click(getCheckbox("Heavy"));
    fireEvent.click(getSave());
    await screen.findByRole("alert");

    fireEvent.click(getCheckbox("naming"));

    expect(screen.getByRole("alert")).toHaveTextContent("it is empty");

    // Undoing one of two choices leaves one.
    fireEvent.click(getCheckbox("Heavy"));

    expect(screen.getByRole("alert")).toHaveTextContent("it is empty");
    expect(getSave()).toBeEnabled();
  });

  it.each([
    ["too_large", "too large", "This file is too large, so a review doesn't send it."],
    ["empty", "empty", "This file is empty, so a review doesn't send it."],
  ] as const)("only lets a document that is %s be detached, and says that reviews skip it", async (problem, word, reason) => {
    renderDialog(buildDocument(PATH, { tokens: 30_000, problem }));
    await screen.findByRole("checkbox", { name: "Holder" });

    expect(getCheckbox("Heavy")).toBeDisabled();
    expect(getCheckbox("naming")).toBeDisabled();
    expect(getCheckbox("Holder")).toBeEnabled();
    expect(getCheckbox("deprecation-policy")).toBeEnabled();
    const note = within(getRow("Inheritor")).getByText("skill deprecation-policy has it, but reviews skip it");
    expect(note.closest("[title]")).toHaveAttribute("title", reason);
    // The reason is also readable without a mouse, above the lists.
    expect(screen.getByText(new RegExp(`This file is ${word}.*You can still detach it`))).toBeInTheDocument();
    expect(screen.queryByText(/gets it from/)).not.toBeInTheDocument();

    fireEvent.click(getCheckbox("Holder"));
    expect(getCheckbox("Holder")).not.toBeChecked();
    expect(getSave()).toBeEnabled();
  });

  it("names several skills in the agent's skill order", async () => {
    const attachments = {
      agents: [buildAgentAttachments("a1", "Inheritor", [], ["s2", "s1"])],
      skills: [
        buildSkillAttachments("s1", "breaking-change", [PATH]),
        buildSkillAttachments("s2", "deprecation-policy", [PATH]),
      ],
    };
    stubProjectApi({ overview: buildOverview([DOCUMENT]), attachments });
    renderWithProviders(
      <ToastProvider>
        <AttachDialog repoId="r1" document={DOCUMENT} onClose={() => {}} />
      </ToastProvider>,
    );

    expect(await screen.findByText("gets it from skills deprecation-policy, breaking-change")).toBeInTheDocument();
  });

  it("keeps the choices over a reload, and doesn't detach what was attached elsewhere meanwhile", async () => {
    const { api } = renderDialog(DOCUMENT);
    await waitForRows();
    fireEvent.click(getCheckbox("Heavy"));

    api.attachments = {
      ...api.attachments,
      agents: api.attachments.agents.map((agent) => {
        return agent.id === "a4" ? buildAgentAttachments("a4", agent.name, [PATH], ["s2"]) : agent;
      }),
    };
    // Coming back to the window reloads the attachments.
    fireEvent(window, new Event("visibilitychange"));
    await waitFor(() => expect(getCheckbox("Empty skill user")).toBeChecked());

    expect(getCheckbox("Heavy")).toBeChecked();
    fireEvent.click(getSave());
    await waitFor(() => expect(api.countRequests("POST", "/attachments/changes")).toBe(1));
    expect(api.requests.find((request) => request.method === "POST")!.body).toEqual({
      path: PATH,
      attach: { agent_ids: ["a2"], skill_ids: [] },
      detach: { agent_ids: [], skill_ids: [] },
    });
  });

  it("says in the plural that several skills have a document that reviews skip", async () => {
    stubProjectApi({
      overview: buildOverview([buildDocument(PATH, { problem: "empty" })]),
      attachments: {
        agents: [buildAgentAttachments("a1", "Inheritor", [], ["s2", "s1"])],
        skills: [
          buildSkillAttachments("s1", "breaking-change", [PATH]),
          buildSkillAttachments("s2", "deprecation-policy", [PATH]),
        ],
      },
    });
    renderWithProviders(
      <ToastProvider>
        <AttachDialog repoId="r1" document={buildDocument(PATH, { problem: "empty" })} onClose={() => {}} />
      </ToastProvider>,
    );

    expect(
      await screen.findByText("skills deprecation-policy, breaking-change have it, but reviews skip it"),
    ).toBeInTheDocument();
  });
});
