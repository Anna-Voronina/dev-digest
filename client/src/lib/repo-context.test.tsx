import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { setAddress } from "@/test/navigation";
import { REPO, stubProjectApi } from "@/test/project-context";
import { RepoProvider, useActiveRepo } from "./repo-context";

vi.mock("next/navigation", async () => (await import("@/test/navigation")).navigationModule);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const REPOS = [REPO, { ...REPO, id: "r2", full_name: "acme/web" }];

function ActiveRepo() {
  const { repoId, reposLoaded } = useActiveRepo();

  return <p>{reposLoaded ? `active ${repoId}` : "loading"}</p>;
}

function renderAt(address: string, storedId: string | null) {
  if (storedId) {
    localStorage.setItem("dd-repo", storedId);
  }

  setAddress(address);
  stubProjectApi({ repos: REPOS });
  renderWithProviders(
    <RepoProvider>
      <ActiveRepo />
    </RepoProvider>,
  );
}

describe("RepoProvider", () => {
  it("makes a repository opened by its address the active one, also on later pages and after a reload", async () => {
    renderAt("/repos/r2/pulls", "r1");

    expect(await screen.findByText("active r2")).toBeInTheDocument();

    await act(async () => setAddress("/agents/a1"));

    expect(screen.getByText("active r2")).toBeInTheDocument();
    expect(localStorage.getItem("dd-repo")).toBe("r2");
    cleanup();

    renderAt("/agents/a1", null);

    expect(await screen.findByText("active r2")).toBeInTheDocument();
  });

  it("never stores an unknown id from the address", async () => {
    renderAt("/repos/gone/pulls", "r2");

    expect(await screen.findByText("active gone")).toBeInTheDocument();
    expect(localStorage.getItem("dd-repo")).toBe("r2");
  });

  it("takes the first repository when the stored one was removed", async () => {
    renderAt("/agents/a1", "removed");

    expect(await screen.findByText("active r1")).toBeInTheDocument();
  });
});
