import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { PrHistoryItem } from "@devdigest/shared";
import { createHistory } from "@/test/blast";
import { getMessage, renderWithProviders } from "@/test/render";
import { PriorPulls } from "./PriorPulls";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function getHistoryMessage(key: string): string {
  return getMessage(`blast.history.${key}`);
}

function respondJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function respondError(code: string, status: number): Response {
  return respondJson({ error: { code, message: "no" } }, status);
}

function renderBlock(answer: () => Response | Promise<Response>, repoFullName: string | null = "acme/app") {
  const fetchMock = vi.fn(async () => answer());
  vi.stubGlobal("fetch", fetchMock);
  renderWithProviders(<PriorPulls prId="pr-1" headSha="head" paths={["src/a.ts"]} repoFullName={repoFullName} />);

  return { fetchMock, header: screen.getByRole("button", { name: /^Prior PRs touching these files/ }) };
}

function createPriorPull(overrides: Partial<PrHistoryItem> = {}): PrHistoryItem {
  return {
    pr_number: 41,
    title: "**Add** limiter",
    author: "marisa",
    merged_at: "2026-03-05T10:00:00Z",
    files_overlap: ["src/a.ts", "src/b.ts", "src/c.ts"],
    notes: "",
    ...overrides,
  };
}

describe("PriorPulls", () => {
  it("starts closed, asks right away and lists each PR with its author, date, files and link", async () => {
    const history = createHistory({
      history: [createPriorPull(), createPriorPull({ pr_number: 39, title: "Older" })],
    });
    const { header, fetchMock } = renderBlock(() => respondJson(history));

    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(header).toHaveTextContent("2");
    });
    expect(screen.queryByText("marisa")).not.toBeInTheDocument();

    fireEvent.click(header);

    expect(header).toHaveAttribute("aria-expanded", "true");
    // The title is a stranger's text, so Markdown stays as written.
    const link = screen.getByRole("link", { name: "#41 **Add** limiter" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/app/pull/41");
    expect(link).toHaveAttribute("target", "_blank");
    const row = link.closest("li")!;
    expect(within(row).getByText("marisa")).toBeInTheDocument();
    expect(within(row).getByText("merged Mar 5, 2026")).toBeInTheDocument();
    const files = within(row).getByRole("list", { name: getHistoryMessage("sharedFiles") });
    expect(within(files).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "src/a.ts",
      "src/b.ts",
      "src/c.ts",
    ]);
    expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/most changed/)).not.toBeInTheDocument();
  });

  it("shows the first 3 files with an `N more` button, for each row on its own", async () => {
    const files = ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"];
    const history = createHistory({
      history: [createPriorPull({ files_overlap: files }), createPriorPull({ pr_number: 39, files_overlap: files })],
    });
    const { header } = renderBlock(() => respondJson(history), null);
    fireEvent.click(header);
    const [first, second] = await screen.findAllByRole("button", { name: "2 more" });

    expect(screen.queryByText("src/d.ts")).not.toBeInTheDocument();
    expect(first).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();

    fireEvent.click(first!);

    expect(first).toHaveTextContent("Show fewer");
    expect(first).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByText("src/d.ts")).toHaveLength(1);
    expect(second).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(first!);
    expect(screen.queryByText("src/d.ts")).not.toBeInTheDocument();
    expect(first).toHaveAttribute("aria-expanded", "false");
  });

  it.each([
    ["all files were checked", 2, 2],
    ["not all files were checked", 20, 55],
  ])("says `No prior PRs found.` when %s, and notes unchecked files", async (_name, checked, total) => {
    const { header } = renderBlock(() => respondJson(createHistory({ files_checked: checked, files_total: total })));

    fireEvent.click(header);

    expect(await screen.findByText("No prior PRs found.")).toBeInTheDocument();
    expect(screen.queryByText("Only the 20 most changed of 55 files were checked.") !== null).toBe(total > checked);
  });

  it("says that it is loading", () => {
    const { header } = renderBlock(() => new Promise<Response>(() => {}));

    fireEvent.click(header);

    expect(screen.getByRole("status")).toHaveTextContent(getHistoryMessage("loading"));
  });

  it("asks for a GitHub token, without a retry button", async () => {
    const { header } = renderBlock(() => respondError("github_unavailable", 400));

    fireEvent.click(header);

    expect(await screen.findByText(getHistoryMessage("noToken"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: getMessage("blast.tryAgain") })).not.toBeInTheDocument();
  });

  it("keeps the focused button while a retry runs, and then shows the answer", async () => {
    let answer: () => Response | Promise<Response> = () => respondError("external_service_error", 502);
    const { header, fetchMock } = renderBlock(() => answer());
    fireEvent.click(header);
    const button = await screen.findByRole("button", { name: getMessage("blast.tryAgain") });
    let release: (response: Response) => void = () => {};
    answer = () => new Promise<Response>((resolve) => (release = resolve));

    button.focus();
    fireEvent.click(button);
    await vi.waitFor(() => {
      expect(button).toHaveAttribute("aria-disabled", "true");
    });
    fireEvent.click(button);

    expect(button).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent(getHistoryMessage("failed"));
    expect(screen.queryByText(getHistoryMessage("loading"))).not.toBeInTheDocument();

    // A retry that finds no token switches to the token text.
    await act(async () => release(respondError("github_unavailable", 400)));

    expect(await screen.findByText(getHistoryMessage("noToken"))).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
