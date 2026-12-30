import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { setAddress } from "@/test/navigation";
import { stubProjectApi } from "@/test/project-context";
import { RepoProvider } from "@/lib/repo-context";
import { useShellContext } from "./useShellContext";

vi.mock("next/navigation", async () => (await import("@/test/navigation")).navigationModule);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function RemoveButton() {
  const shell = useShellContext({ onOpenCommandPalette: () => {} });

  return (
    <button disabled={(shell.repos ?? []).length === 0} onClick={() => shell.onRemoveRepo?.("r1")}>
      Remove
    </button>
  );
}

describe("removing a repository", () => {
  it("asks first and says that the document attachments are lost too", async () => {
    setAddress("/agents");
    stubProjectApi();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithProviders(
      <RepoProvider>
        <RemoveButton />
      </RepoProvider>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove" })).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]![0]).toContain("acme/api");
    expect(confirm.mock.calls[0]![0]).toMatch(/documents attached to agents and skills for this repository are lost/i);
  });
});
