import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { BlastRadiusResponse } from "@devdigest/shared";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { createBlast, createCaller, createImpact } from "@/test/blast";
import { getMessage } from "@/test/render";
import { BlastGraphModal } from "./BlastGraphModal";

afterEach(() => {
  cleanup();
});

const BLAST = createBlast({
  downstream: [
    createImpact("sum", [createCaller("src/routes.ts", { name: "list", line: 4, endpoints: ["GET /sums"] })]),
    createImpact("title", [createCaller("src/jobs.ts", { name: "run", line: 7, endpoints: ["GET /titles"] })]),
  ],
});

function renderModal(blast: BlastRadiusResponse = BLAST, onClose = vi.fn()) {
  const wrap = (shown: BlastRadiusResponse) => (
    <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
      <BlastGraphModal blast={shown} repoFullName="acme/app" onClose={onClose} />
    </NextIntlClientProvider>
  );
  const view = render(wrap(blast));

  return { onClose, reload: (next: BlastRadiusResponse) => view.rerender(wrap(next)) };
}

/** The boxes of `BLAST`, by their accessible names. */
function getBoxes() {
  return {
    sum: screen.getByRole("group", { name: "Changed symbol sum, connected to list (src/routes.ts:4)" }),
    title: screen.getByRole("group", { name: "Changed symbol title, connected to run (src/jobs.ts:7)" }),
    list: screen.getByRole("link", { name: "Caller list, src/routes.ts:4" }),
    routesFile: screen.getByRole("link", { name: "Caller file src/routes.ts" }),
    sums: screen.getByRole("group", { name: "Endpoint GET /sums, connected to src/routes.ts" }),
    titles: screen.getByRole("group", { name: "Endpoint GET /titles, connected to src/jobs.ts" }),
  };
}

function checkIsFaded(box: HTMLElement): boolean {
  return box.closest(".opacity-20") !== null;
}

function countAccentLines(): number {
  return document.querySelectorAll('path[stroke="var(--accent)"]').length;
}

describe("BlastGraphModal", () => {
  it("heads four columns with their counts, says `None found` for an empty one and explains the lines", () => {
    renderModal();

    const headings = screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(headings).toEqual(["2 symbols", "2 callers", "2 endpoints", "0 cron jobs"]);
    expect(screen.getByText(getMessage("blast.graph.noneFound"))).toBeInTheDocument();
    expect(screen.getByText(getMessage("blast.graph.legend.reachedThroughFile"))).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: getMessage("blast.graph.title") })).toBeInTheDocument();
    // Only a symbol's tooltip says more than its box.
    expect(getBoxes().sum).toHaveAttribute("title", "sum (function) — src/sum.ts");
    expect(getBoxes().sums).toHaveAttribute("title", "GET /sums");
    expect(getBoxes().list).toHaveAttribute(
      "href",
      "https://github.com/acme/app/blob/abc1234def5678/src/routes.ts#L4",
    );
    expect(getBoxes().routesFile).toHaveAttribute(
      "href",
      "https://github.com/acme/app/blob/abc1234def5678/src/routes.ts",
    );
  });

  it("shows plain text without an indexed commit", () => {
    renderModal({ ...BLAST, indexed_sha: null });

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Caller list, src/routes.ts:4" })).toHaveAttribute("tabindex", "0");
  });

  it("keeps the hovered box's path and fades the rest until the pointer leaves", () => {
    renderModal();
    const boxes = getBoxes();

    fireEvent.mouseEnter(boxes.sums);

    for (const box of [boxes.sum, boxes.list, boxes.routesFile, boxes.sums]) {
      expect(checkIsFaded(box)).toBe(false);
    }
    expect(checkIsFaded(boxes.title)).toBe(true);
    expect(checkIsFaded(boxes.titles)).toBe(true);
    expect(countAccentLines()).toBe(2);

    fireEvent.mouseLeave(boxes.sums);

    expect(Object.values(boxes).filter(checkIsFaded)).toEqual([]);
    expect(countAccentLines()).toBe(0);
  });

  it("highlights on keyboard focus too, and the pointer wins over it", () => {
    renderModal();
    const boxes = getBoxes();

    fireEvent.focus(boxes.sum);
    expect(checkIsFaded(boxes.title)).toBe(true);
    expect(checkIsFaded(boxes.sum)).toBe(false);

    fireEvent.mouseEnter(boxes.title);
    expect(checkIsFaded(boxes.title)).toBe(false);
    expect(checkIsFaded(boxes.sum)).toBe(true);

    fireEvent.mouseLeave(boxes.title);
    expect(checkIsFaded(boxes.title)).toBe(true);

    fireEvent.blur(boxes.sum);
    expect(Object.values(boxes).filter(checkIsFaded)).toEqual([]);
  });

  it("starts on all symbols with few callers, and shows one when it is chosen", () => {
    renderModal();
    const selector = screen.getByRole("combobox", { name: getMessage("blast.graph.selector.label") });

    expect(selector).toHaveDisplayValue(getMessage("blast.graph.selector.all"));
    fireEvent.change(selector, { target: { value: screen.getByRole("option", { name: "title" }).getAttribute("value") } });

    expect(screen.queryByRole("group", { name: /^Changed symbol sum/ })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: /^Changed symbol title/ })).toBeInTheDocument();
  });

  it("starts on the first symbol with more than 20 callers, and keeps a choice that still exists", () => {
    const many = Array.from({ length: 20 }, (_, index) => createCaller(`src/use-${index}.ts`));
    const impacts = [createImpact("sum", many), createImpact("title", [createCaller("src/jobs.ts")])];
    const modal = renderModal(createBlast({ downstream: impacts }));
    const selector = screen.getByRole("combobox");

    expect(selector).toHaveDisplayValue("sum");
    fireEvent.change(selector, { target: { value: screen.getByRole("option", { name: "title" }).getAttribute("value") } });
    modal.reload(createBlast({ downstream: impacts, indexed_sha: "fff" }));
    expect(screen.getByRole("combobox")).toHaveDisplayValue("title");

    modal.reload(createBlast({ downstream: [impacts[0]!, createImpact("other", [createCaller("src/o.ts")])] }));
    expect(screen.getByRole("combobox")).toHaveDisplayValue("sum");
  });

  it("has no selector for one symbol", () => {
    renderModal(createBlast());

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("closes with Escape, the close button and a click outside", () => {
    const { onClose } = renderModal();
    const dialog = screen.getByRole("dialog");

    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    // The backdrop is just before the dialog, and has no role or name.
    fireEvent.click(dialog.previousElementSibling!);

    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
