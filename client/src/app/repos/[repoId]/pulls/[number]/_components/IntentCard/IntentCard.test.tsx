import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { PrIntentRecord, PrIntentState } from "@devdigest/shared";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { createQueryClient } from "@/lib/providers";
import { notify } from "@/lib/toast";
import { getMessage, renderWithProviders } from "@/test/render";
import { IntentCard } from "./IntentCard";

const INTENT: PrIntentRecord = {
  pr_id: "pr-1",
  summary: "Stops abuse of the public API.",
  in_scope: ["Rate limiting"],
  out_of_scope: ["Authentication changes"],
  confidence: "high",
  sources: [
    { kind: "title", label: "title", status: "used", reason: null },
    { kind: "description", label: "description", status: "shortened", reason: null },
    { kind: "issue", label: "#471", status: "used", reason: null },
    { kind: "document", label: "docs/plan.md", status: "missing", reason: "unavailable" },
    { kind: "ticket", label: "ENG-12", status: "missing", reason: "not_connected" },
    { kind: "issue", label: "other/repo#3", status: "missing", reason: "other_repo" },
    { kind: "link", label: "example.com/spec", status: "missing", reason: "unsupported" },
    { kind: "issue", label: "#9", status: "missing", reason: "limit" },
    { kind: "description", label: "description", status: "missing", reason: "empty" },
  ],
  provider: "openrouter",
  model: "deepseek/deepseek-v4-flash",
  generated_at: "2000-01-01T00:00:00.000Z",
};

const READY: PrIntentState = { intent: INTENT, is_outdated: false, is_generating: false };
const EMPTY: PrIntentState = { intent: null, is_outdated: false, is_generating: false };

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function getCardMessage(key: string): string {
  return getMessage(`brief.intentCard.${key}`);
}

function respondJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function respondError(message: string): Response {
  return respondJson({ error: { code: "external_service_error", message } }, 502);
}

/** GET answers with what `readState` returns; POST with what `answerPost` returns. */
function stubApi(readState: () => Response, answerPost: () => Response | Promise<Response> = () => respondJson(READY)) {
  fetchMock.mockImplementation(async (_url, init) => {
    return init?.method === "POST" ? answerPost() : readState();
  });
  vi.stubGlobal("fetch", fetchMock);
}

function countPosts(): number {
  return fetchMock.mock.calls.filter(([, init]) => {
    return init?.method === "POST";
  }).length;
}

/** The card with the app's own query client, which the test can keep across a remount. */
function renderWithClient(queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
        <IntentCard prId="pr-1" />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

function getCard() {
  return within(screen.getByRole("region", { name: getMessage("brief.block.intent") }));
}

describe("IntentCard", () => {
  it("shows the summary, both lists, confidence, sources and missing context with reasons", async () => {
    stubApi(() => respondJson(READY));
    renderWithProviders(<IntentCard prId="pr-1" />);

    await screen.findByText(INTENT.summary);
    const card = getCard();
    expect(card.getByText(getCardMessage("confidence.high"))).toBeInTheDocument();
    expect(card.getByText("Rate limiting")).toBeInTheDocument();
    expect(card.getByText("Authentication changes")).toBeInTheDocument();

    const used = card.getByRole("heading", { name: getCardMessage("sources") }).parentElement!;
    expect(used).toHaveTextContent(getCardMessage("sourceKind.title"));
    expect(used).toHaveTextContent(`${getCardMessage("sourceKind.description")} ${getCardMessage("shortened")}`);
    expect(used).toHaveTextContent("#471");

    const missing = card.getByRole("heading", { name: getCardMessage("missingContext") }).parentElement!;
    const rows = within(missing).getAllByRole("listitem").map((row) => row.textContent);
    expect(rows).toEqual([
      `·docs/plan.md — ${getCardMessage("reason.unavailable")}`,
      `·ENG-12 — ${getCardMessage("reason.notConnected")}`,
      `·other/repo#3 — ${getCardMessage("reason.otherRepo")}`,
      `·example.com/spec — ${getCardMessage("reason.unsupported")}`,
      `·#9 — ${getCardMessage("reason.limit")}`,
      `·${getCardMessage("sourceKind.description")} — ${getCardMessage("reason.empty")}`,
    ]);

    expect(card.getByRole("button", { name: getCardMessage("regenerate") })).toBeEnabled();
    expect(card.queryByText(getCardMessage("outdated"))).not.toBeInTheDocument();
    expect(card.queryByText(/^Low confidence/)).not.toBeInTheDocument();
  });

  it("says that the PR changed, that nothing is hidden at low confidence and that a list is empty", async () => {
    stubApi(() =>
      respondJson({ ...READY, is_outdated: true, intent: { ...INTENT, confidence: "low", out_of_scope: [] } }),
    );
    renderWithProviders(<IntentCard prId="pr-1" />);

    expect(await screen.findByText(getCardMessage("outdated"))).toBeInTheDocument();
    expect(screen.getByText(getCardMessage("lowConfidenceNote.modelUnsure"))).toBeInTheDocument();
    expect(screen.getByText(getCardMessage("nothingListed"))).toBeInTheDocument();
    expect(screen.getByText(getCardMessage("confidence.low"))).toBeInTheDocument();
  });

  it("says why confidence is low when the PR has no description or sources", async () => {
    stubApi(() =>
      respondJson({
        ...READY,
        intent: {
          ...INTENT,
          confidence: "low",
          sources: [
            { kind: "title", label: "title", status: "used", reason: null },
            { kind: "description", label: "description", status: "missing", reason: "empty" },
          ],
        },
      }),
    );
    renderWithProviders(<IntentCard prId="pr-1" />);

    expect(await screen.findByText(getCardMessage("lowConfidenceNote.noSources"))).toBeInTheDocument();
  });

  it("shows text from the API as plain text, without markup or links", async () => {
    const hostile = '<img src=x onerror=alert(1)> **bold** [link](https://evil.example)';
    stubApi(() =>
      respondJson({
        ...READY,
        intent: {
          ...INTENT,
          summary: hostile,
          in_scope: [hostile],
          sources: [{ kind: "link", label: "https://evil.example/x", status: "used", reason: null }],
        },
      }),
    );
    renderWithProviders(<IntentCard prId="pr-1" />);

    expect(await screen.findAllByText(hostile)).toHaveLength(2);
    expect(screen.getByText("https://evil.example/x")).toBeInTheDocument();
    expect(screen.queryByRole("img", { hidden: false })).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("shows skeletons while the intent is first loading, and none once it is there", async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderWithProviders(<IntentCard prId="pr-1" />);
    // The skeleton has no role or text, only its class.
    const countSkeletons = () => container.getElementsByClassName("skeleton").length;

    expect(countSkeletons()).toBeGreaterThan(0);
    expect(screen.queryByText(getCardMessage("notGeneratedTitle"))).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    await act(async () => {
      answer(respondJson(READY));
    });

    expect(await screen.findByText(INTENT.summary)).toBeInTheDocument();
    expect(countSkeletons()).toBe(0);
  });

  it("shows a failed load with a retry that loads the intent", async () => {
    let isBroken = true;
    stubApi(() => (isBroken ? respondError("down") : respondJson(READY)));
    renderWithProviders(<IntentCard prId="pr-1" />);

    // Loading: neither content nor the empty state yet.
    expect(screen.queryByText(getCardMessage("notGeneratedTitle"))).not.toBeInTheDocument();
    expect(await screen.findByText(getCardMessage("loadError"))).toBeInTheDocument();

    isBroken = false;
    fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }));

    expect(await screen.findByText(INTENT.summary)).toBeInTheDocument();
  });

  it("generates the first intent with one request on a double click", async () => {
    let answer!: (response: Response) => void;
    stubApi(
      () => respondJson(EMPTY),
      () => new Promise((resolve) => (answer = resolve)),
    );
    renderWithProviders(<IntentCard prId="pr-1" />);
    const button = await screen.findByRole("button", { name: getCardMessage("generate") });
    expect(screen.getByText(getCardMessage("notGeneratedTitle"))).toBeInTheDocument();

    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });

    expect(await screen.findByText(getCardMessage("generatingBody"))).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(getCardMessage("generating"));
    expect(screen.queryByText(getCardMessage("notGeneratedTitle"))).not.toBeInTheDocument();
    expect(button).toBeDisabled();

    await act(async () => {
      answer(respondJson(READY));
    });

    expect(await screen.findByText(INTENT.summary)).toBeInTheDocument();
    expect(countPosts()).toBe(1);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("keeps the saved intent visible while a review prepares a new one, and polls until it is there", async () => {
    let state: PrIntentState = { ...READY, is_generating: true };
    stubApi(() => respondJson(state));
    vi.useFakeTimers();
    renderWithProviders(<IntentCard prId="pr-1" />);
    await act(() => vi.advanceTimersByTimeAsync(10));

    expect(screen.getByRole("status")).toHaveTextContent(getCardMessage("updating"));
    expect(screen.getByText(INTENT.summary)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: getCardMessage("regenerate") })).toBeDisabled();

    state = { ...READY, intent: { ...INTENT, summary: "The new summary." } };
    await act(() => vi.advanceTimersByTimeAsync(4_100));

    expect(screen.getByText("The new summary.")).toBeInTheDocument();
    const requests = fetchMock.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(fetchMock.mock.calls.length).toBe(requests);
  });

  it("shows a failed generation in the card without a toast, also after coming back", async () => {
    const toast = vi.spyOn(notify, "error").mockImplementation(() => {});
    stubApi(
      () => respondJson(READY),
      () => respondError("The model didn't answer"),
    );
    const queryClient = createQueryClient();
    const firstVisit = renderWithClient(queryClient);

    fireEvent.click(await screen.findByRole("button", { name: getCardMessage("regenerate") }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The model didn't answer");
    expect(screen.getByText(INTENT.summary)).toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();

    firstVisit.unmount();
    renderWithClient(queryClient);

    expect(screen.getByRole("alert")).toHaveTextContent("The model didn't answer");

    // The spy does see a failed mutation that doesn't show its own error.
    await act(async () => {
      await queryClient
        .getMutationCache()
        .build(queryClient, { mutationFn: () => Promise.reject(new Error("other")) })
        .execute(undefined)
        .catch(() => {});
    });
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["is shown with no saved intent", null, true],
    ["is shown next to an older intent", "2000-01-01T00:00:00.000Z", true],
    ["is hidden once a newer intent has loaded", "2999-01-01T00:00:00.000Z", false],
  ])("the error of a failed generation %s", async (_name, generatedAt, isShown) => {
    let state: PrIntentState = EMPTY;
    let fail!: () => void;
    stubApi(
      () => respondJson(state),
      () => {
        return new Promise((resolve) => {
          fail = () => resolve(respondError("boom"));
        });
      },
    );
    renderWithProviders(<IntentCard prId="pr-1" />);

    fireEvent.click(await screen.findByRole("button", { name: getCardMessage("generate") }));
    await screen.findByText(getCardMessage("generatingBody"));
    // For example, a review saved an intent while this request was running.
    state = generatedAt
      ? { ...READY, intent: { ...INTENT, summary: "Loaded afterwards.", generated_at: generatedAt } }
      : EMPTY;
    await act(async () => {
      fail();
    });
    // The error is only known once the request and the reload after it have ended.
    await waitFor(() => {
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });

    expect(screen.queryByText("Loaded afterwards.") !== null).toBe(generatedAt !== null);
    expect(screen.queryByRole("alert") !== null).toBe(isShown);
  });
});

describe("IntentCard — the notes it shares with the PR Brief card", () => {
  it("says that a saved intent is outdated in a warning without a button (AC-61)", async () => {
    stubApi(() => respondJson({ ...READY, is_outdated: true }));
    renderWithProviders(<IntentCard prId="pr-1" />);

    const note = await screen.findByRole("note");

    expect(note).toHaveTextContent("The PR has changed since this intent was generated.");
    expect(within(note).queryByRole("button")).not.toBeInTheDocument();
  });

  it("says in the title row that the intent is being updated, to screen readers too (AC-62)", async () => {
    stubApi(
      () => respondJson(READY),
      () => new Promise<Response>(() => {}),
    );
    renderWithClient(createQueryClient());
    await screen.findByText(INTENT.summary);
    const status = getCard().getByRole("status");
    expect(status).toBeEmptyDOMElement();

    fireEvent.click(getCard().getByRole("button", { name: getCardMessage("regenerate") }));

    await waitFor(() => {
      expect(status).toHaveTextContent("Updating the intent…");
    });
    expect(status.parentElement).toContainElement(getCard().getByRole("button", { name: getCardMessage("regenerate") }));
    expect(screen.getByText(INTENT.summary)).toBeInTheDocument();
  });
});
