/* The Context tab inside the skill editor. The tab is kept in the address, so these tests
   use a `next/navigation` double that follows it. */
import { useState, type ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { Skill } from "@devdigest/shared";
import { renderWithProviders } from "@/test/render";
import { router, setAddress } from "@/test/navigation";
import {
  buildDocument,
  buildOverview,
  buildSkillAttachments,
  respondJson,
  stubProjectApi,
} from "@/test/project-context";
import { RepoProvider } from "@/lib/repo-context";
import { ToastProvider } from "@/lib/toast";
import { SkillEditor } from "./SkillEditor";

vi.mock("next/navigation", async () => (await import("@/test/navigation")).navigationModule);

// The app shell needs the whole app's providers; the editor is what's tested.
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => {
    return <>{children}</>;
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.push.mockClear();
  router.replace.mockClear();
  localStorage.clear();
});

function buildSkill(id: string, name: string): Skill {
  return {
    id,
    name,
    description: "Use when reviewing.",
    type: "rubric",
    source: "manual",
    body: "Body",
    enabled: true,
    version: 1,
    injection_check: { status: "clean", findings: [] },
  };
}

const SKILLS = [buildSkill("sk1", "edge-cases"), buildSkill("sk2", "flaky-tests")];

describe("SkillEditor — Context tab", () => {
  it("has the tab, keeps unsaved documents over another tab, and drops them for another skill", async () => {
    setAddress("/skills/sk1?tab=context");
    stubProjectApi({
      overview: buildOverview([buildDocument("docs/a.md")]),
      attachments: {
        agents: [],
        skills: [buildSkillAttachments("sk1", "edge-cases"), buildSkillAttachments("sk2", "flaky-tests")],
      },
      override: (request) => {
        const skill = SKILLS.find((candidate) => request.path === `/skills/${candidate.id}`);

        if (skill) {
          return respondJson(skill);
        }

        return request.path === "/skills"
          ? respondJson(SKILLS.map((listed) => ({ ...listed, agent_count: 0 })))
          : undefined;
      },
    });

    /** The route gives the editor the skill of the address. */
    function EditorPage() {
      const [skillId, setSkillId] = useState("sk1");

      return (
        <>
          <button onClick={() => setSkillId(skillId === "sk1" ? "sk2" : "sk1")}>Other skill</button>
          <SkillEditor skillId={skillId} />
        </>
      );
    }

    renderWithProviders(
      <ToastProvider>
        <RepoProvider>
          <EditorPage />
        </RepoProvider>
      </ToastProvider>,
    );
    const getDocumentCheckbox = () => {
      return screen.findByRole("checkbox", { name: "Attach docs/a.md" });
    };

    fireEvent.click(await getDocumentCheckbox());
    fireEvent.click(screen.getByRole("button", { name: "Config" }));

    expect(screen.queryByRole("checkbox", { name: "Attach docs/a.md" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Context" }));

    expect(await getDocumentCheckbox()).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Other skill" }));
    await screen.findByRole("heading", { name: "flaky-tests" });
    fireEvent.click(screen.getByRole("button", { name: "Other skill" }));
    await screen.findByRole("heading", { name: "edge-cases" });

    expect(await getDocumentCheckbox()).not.toBeChecked();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });
});
