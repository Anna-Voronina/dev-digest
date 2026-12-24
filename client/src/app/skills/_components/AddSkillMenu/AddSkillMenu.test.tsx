import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent } from "@testing-library/react";
import { renderWithProviders } from "@/test/render";
import { ToastProvider } from "@/lib/toast";
import { AddSkillMenu } from "./AddSkillMenu";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

describe("AddSkillMenu", () => {
  it.each([
    ["Import from file", "Skill file"],
    ["Import from URL", "Skill URL"],
  ])("%s opens the drawer on its own tab", (menuItem, fieldLabel) => {
    renderWithProviders(
      <ToastProvider>
        <AddSkillMenu />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add Skill" }));
    fireEvent.click(screen.getByText(menuItem));

    expect(screen.getByLabelText(fieldLabel)).toBeInTheDocument();
  });
});
