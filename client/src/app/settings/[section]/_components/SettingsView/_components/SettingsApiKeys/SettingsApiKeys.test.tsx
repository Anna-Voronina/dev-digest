import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { getMessage, renderWithProviders } from "@/test/render";
import { SettingsApiKeys } from "./SettingsApiKeys";

/** S11 (security hardening) — a verified key leaves the input; a failed one stays for fixing. */

const mutateAsync = vi.fn();
const secretsStatus = { openai: true, anthropic: false, openrouter: false, github: false, linear: false };
vi.mock("@/lib/hooks", () => ({
  useTestConnection: () => ({ mutateAsync, isPending: false }),
  useSecretsStatus: () => ({ data: secretsStatus }),
}));

function renderView() {
  return renderWithProviders(<SettingsApiKeys />);
}

afterEach(() => {
  cleanup();
  mutateAsync.mockReset();
  secretsStatus.linear = false;
});

async function typeAndTest(value: string) {
  const input = screen.getAllByPlaceholderText(getMessage("settings.apiKeys.placeholder"))[0] as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getAllByRole("button", { name: getMessage("settings.apiKeys.testConnection") })[0]!);
  return input;
}

describe("SettingsApiKeys", () => {
  it("clears the input after the key is verified and saved", async () => {
    mutateAsync.mockResolvedValue({ provider: "openai", ok: true, message: "OK — 3 models available" });
    renderView();
    const input = await typeAndTest("sk-new");
    await screen.findByText("OK — 3 models available");
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ key: "sk-new" }));
    await waitFor(() => expect(input.value).toBe(""));
  });

  it("keeps the input when the check fails, so the typo can be fixed", async () => {
    mutateAsync.mockResolvedValue({ provider: "openai", ok: false, message: "401 — key not saved" });
    renderView();
    const input = await typeAndTest("sk-typo");
    await screen.findByText("401 — key not saved");
    expect(input.value).toBe("sk-typo");
  });

  it("has a Linear row that tests its key as linear and shows whether one is saved", async () => {
    mutateAsync.mockResolvedValue({ provider: "linear", ok: true, message: "Connected as Ada" });
    renderView();
    const configured = getMessage("settings.apiKeys.configured");
    const countConfigured = () => screen.queryAllByText(configured).length;
    const before = countConfigured();
    expect(screen.getByText(getMessage("settings.apiKeys.linearLabel"))).toBeInTheDocument();
    expect(screen.getByText(getMessage("settings.apiKeys.linearHint"))).toBeInTheDocument();

    const inputs = screen.getAllByPlaceholderText(getMessage("settings.apiKeys.placeholder"));
    const buttons = screen.getAllByRole("button", { name: getMessage("settings.apiKeys.testConnection") });
    expect(inputs).toHaveLength(5);
    fireEvent.change(inputs[4]!, { target: { value: "lin_api_new" } });
    fireEvent.click(buttons[4]!);

    await screen.findByText("Connected as Ada");
    expect(mutateAsync).toHaveBeenCalledWith({ provider: "linear", key: "lin_api_new" });

    cleanup();
    secretsStatus.linear = true;
    renderView();
    expect(countConfigured()).toBe(before + 1);
  });
});
