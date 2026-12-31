import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { LOCALE, loadMessages } from "@/i18n/load-messages";
import { getMessage, renderWithProviders } from "@/test/render";
import type { PrFile } from "@/lib/types";
import type { CommentDraftsType, DiffCommentApi } from "../comments";
import type { IDiffLineMark, IDiffNote, IDiffNotes } from "../notes";
import { DiffViewer } from "./DiffViewer";

afterEach(cleanup);

const FILES: PrFile[] = [
  {
    path: "src/a.ts",
    additions: 2,
    deletions: 1,
    patch: "@@ -1,2 +1,3 @@\n first line\n-old line\n\\ No newline at end of file\n+second line\n+third line",
  },
  { path: "src/binary.png", additions: 0, deletions: 0, patch: null },
];

const RED: IDiffLineMark = { color: "rgb(255, 0, 0)", icon: "AlertOctagon", label: "stop" };
const YELLOW: IDiffLineMark = { color: "rgb(255, 200, 0)", icon: "AlertTriangle", label: "careful" };

function createNote(id: string, line: number, mark: IDiffLineMark | null, path = "src/a.ts"): IDiffNote {
  return { id, path, line, mark, content: <p>{id}</p> };
}

function renderViewer(items: IDiffNote[], isContentVisible = true) {
  const notes: IDiffNotes = {
    items,
    isContentVisible,
    markedFileLabel: "Marked file",
    unplacedTitle: "Not on a line",
  };

  return renderWithProviders(<DiffViewer files={FILES} notes={notes} />);
}

/** Whether the first text comes before the second in the page. */
function isBefore(first: string, second: string): boolean {
  return Boolean(
    screen.getByText(first).compareDocumentPosition(screen.getByText(second)) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

describe("DiffViewer notes", () => {
  it("shows each note under its line, marks the line with the first mark and gives the file a dot", () => {
    renderViewer([createNote("dismissed note", 2, null), createNote("yellow note", 2, YELLOW), createNote("red note", 2, RED)]);

    expect(isBefore("second line", "dismissed note")).toBe(true);
    expect(isBefore("dismissed note", "yellow note")).toBe(true);
    expect(isBefore("yellow note", "red note")).toBe(true);
    expect(isBefore("red note", "third line")).toBe(true);
    expect(screen.queryByText("Not on a line")).not.toBeInTheDocument();
    expect(screen.queryByText(/No newline at end of file/)).not.toBeInTheDocument();

    expect(screen.getByText("careful")).toBeInTheDocument();
    expect(screen.queryByText("stop")).not.toBeInTheDocument();
    expect(screen.getByText("second line").parentElement!.style.boxShadow).toContain(YELLOW.color);
    expect(screen.getByText("third line").parentElement!.style.boxShadow).toBe("");

    // One dot, on the file with the marked note.
    expect(screen.getAllByRole("img", { name: "Marked file" })).toHaveLength(1);
    expect(screen.getByText("src/a.ts").parentElement).toContainElement(screen.getByRole("img", { name: "Marked file" }));
  });

  it("puts notes without a matching line in a block at the end of their file, also without a patch", () => {
    renderViewer([createNote("far note", 90, RED), createNote("image note", 1, RED, "src/binary.png")]);

    expect(screen.getAllByText("Not on a line")).toHaveLength(2);
    expect(isBefore("third line", "far note")).toBe(true);
    expect(isBefore("far note", "src/binary.png")).toBe(true);
    expect(isBefore("No diff text available (binary or unfetched patch).", "image note")).toBe(true);
    // A note outside the patch still gives its file a dot.
    expect(screen.getAllByRole("img", { name: "Marked file" })).toHaveLength(2);
  });

  it("hides only the content, keeping the dot, bar and label", () => {
    renderViewer([createNote("line note", 2, RED), createNote("far note", 90, RED)], false);

    expect(screen.queryByText("line note")).not.toBeInTheDocument();
    expect(screen.queryByText("far note")).not.toBeInTheDocument();
    expect(screen.queryByText("Not on a line")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Marked file" })).toBeInTheDocument();
    expect(screen.getByText("stop")).toBeInTheDocument();
    expect(screen.getByText("second line").parentElement!.style.boxShadow).toContain(RED.color);
  });

  it("gives no dot or label for notes without a mark, and adds nothing without notes", () => {
    const { container, unmount } = renderViewer([createNote("dismissed note", 2, null)]);

    expect(screen.getByText("dismissed note")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Marked file" })).not.toBeInTheDocument();
    expect(screen.getByText("second line").parentElement!.style.boxShadow).toBe("");
    const elementCount = container.querySelectorAll("*").length;
    unmount();

    const plain = renderWithProviders(<DiffViewer files={FILES} />);

    // Only the note's wrapper and its paragraph are gone.
    expect(plain.container.querySelectorAll("*")).toHaveLength(elementCount - 2);
  });
});

describe("DiffViewer unsent comments", () => {
  function renderCommenting(drafts?: CommentDraftsType) {
    const commenting: DiffCommentApi = {
      comments: [],
      canComment: true,
      showComments: true,
      posting: false,
      drafts,
      onSubmit: async () => {},
    };

    return renderWithProviders(<DiffViewer files={FILES} commenting={commenting} />);
  }

  function openComposer() {
    fireEvent.mouseEnter(screen.getByText("second line").parentElement!.parentElement!);
    fireEvent.click(screen.getByRole("button", { name: "Add a comment on this line" }));
  }

  function typeThenReopenFile() {
    openComposer();
    fireEvent.change(screen.getByPlaceholderText(getMessage("shell.diffViewer.commentPlaceholder")), {
      target: { value: "half a thought" },
    });
    fireEvent.click(screen.getByText("src/a.ts"));
    fireEvent.click(screen.getByText("src/a.ts"));
  }

  it("brings an unsent comment back after closing the file only when the caller keeps drafts", () => {
    const { unmount } = renderCommenting(new Map());
    typeThenReopenFile();
    expect(screen.getByPlaceholderText(getMessage("shell.diffViewer.commentPlaceholder"))).toHaveValue("half a thought");
    unmount();

    renderCommenting();
    typeThenReopenFile();

    expect(screen.queryByPlaceholderText(getMessage("shell.diffViewer.commentPlaceholder"))).not.toBeInTheDocument();
    openComposer();
    expect(screen.getByPlaceholderText(getMessage("shell.diffViewer.commentPlaceholder"))).toHaveValue("");
  });

  it("keeps an open composer on its line number when the patch gains a line above", () => {
    const commenting: DiffCommentApi = {
      comments: [],
      canComment: true,
      showComments: true,
      posting: false,
      drafts: new Map(),
      onSubmit: async () => {},
    };
    const buildViewer = (patch: string) => {
      return <DiffViewer files={[{ path: "src/a.ts", additions: 2, deletions: 0, patch }]} commenting={commenting} />;
    };
    const getRow = (text: string) => {
      return screen.getByText(text).parentElement!.parentElement!;
    };
    const view = render(buildViewer("@@ -5,1 +5,3 @@\n line five\n+line six\n+line seven"), {
      wrapper: ({ children }) => {
        return (
          <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
            {children}
          </NextIntlClientProvider>
        );
      },
    });
    fireEvent.mouseEnter(getRow("line six"));
    fireEvent.click(screen.getByRole("button", { name: "Add a comment on this line" }));
    fireEvent.change(screen.getByPlaceholderText(getMessage("shell.diffViewer.commentPlaceholder")), {
      target: { value: "about line six" },
    });

    // The same lines keep their numbers, but each now sits one row lower.
    view.rerender(buildViewer("@@ -4,2 +4,4 @@\n line four\n line five\n+line six\n+line seven"));

    const composer = screen.getByPlaceholderText(getMessage("shell.diffViewer.commentPlaceholder"));
    expect(screen.getByText("line four")).toBeInTheDocument();
    expect(getRow("line six")).toContainElement(composer);
    expect(composer).toHaveValue("about line six");
  });
});

describe("DiffViewer jump (AC-18, AC-20, AC-56)", () => {
  // Over 200 changed lines, so it starts closed.
  const LONG_FILE: PrFile = {
    path: "src/long.ts",
    additions: 201,
    deletions: 0,
    patch: "@@ -1,1 +10,3 @@\n+long first\n+long second\n+long third",
  };
  const JUMP_FILES: PrFile[] = [LONG_FILE, { path: "src/binary.png", additions: 0, deletions: 0, patch: null }];

  let scrolls: { element: Element; options: unknown }[] = [];
  let focusCalls: { element: Element; options: unknown }[] = [];

  beforeEach(() => {
    scrolls = [];
    focusCalls = [];
    // jsdom has no scrollIntoView, so there is nothing to spy on.
    Element.prototype.scrollIntoView = function recordScroll(this: Element, options?: unknown) {
      scrolls.push({ element: this, options });
    } as Element["scrollIntoView"];
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function recordFocus(this: HTMLElement, options) {
      focusCalls.push({ element: this, options });
      focus.call(this, options);
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function getHeader(path: string): HTMLElement {
    return screen.getByText(path).parentElement!;
  }

  function getRow(text: string): HTMLElement {
    return screen.getByText(text).parentElement!;
  }

  /** The viewer as a caller has it: it clears the jump once the viewer says it is done. */
  function renderJumping() {
    const onJumpDone = vi.fn();
    const buildViewer = (jump: { path: string; line: number | null } | null) => {
      return (
        <NextIntlClientProvider locale={LOCALE} messages={loadMessages(LOCALE)} timeZone="UTC">
          <DiffViewer files={JUMP_FILES} jump={jump} onJumpDone={onJumpDone} />
        </NextIntlClientProvider>
      );
    };
    const view = render(buildViewer(null));

    return {
      onJumpDone,
      jumpTo: (path: string, line: number | null) => {
        view.rerender(buildViewer({ path, line }));
      },
      clearJump: () => {
        view.rerender(buildViewer(null));
      },
    };
  }

  it("opens a long file, scrolls its line to the middle, focuses the header and marks both for 2 seconds", () => {
    vi.useFakeTimers();
    const viewer = renderJumping();
    expect(screen.queryByText("long second")).not.toBeInTheDocument();
    expect(scrolls).toEqual([]);

    viewer.jumpTo("src/long.ts", 11);
    const card = getHeader("src/long.ts").parentElement!;

    expect(scrolls).toEqual([{ element: getRow("long second"), options: { block: "center" } }]);
    expect(focusCalls).toEqual([{ element: getHeader("src/long.ts"), options: { preventScroll: true } }]);
    expect(document.activeElement).toBe(getHeader("src/long.ts"));
    expect(viewer.onJumpDone).toHaveBeenCalledTimes(1);
    viewer.clearJump();
    expect(card.style.border).toContain("var(--accent)");
    expect(getRow("long second").style.outline).toContain("var(--accent)");
    expect(getRow("long first").style.outline).toBe("");

    act(() => {
      vi.advanceTimersByTime(1_999);
    });
    expect(getRow("long second").style.outline).toContain("var(--accent)");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(getRow("long second").style.outline).toBe("");
    expect(card.style.border).not.toContain("var(--accent)");
  });

  it.each<[string, string, number | null]>([
    ["a line that the diff doesn't show", "src/long.ts", 99],
    ["no line", "src/long.ts", null],
    ["a file without a patch", "src/binary.png", 3],
  ])("scrolls to the file's header for %s", (_case, path, line) => {
    const viewer = renderJumping();

    viewer.jumpTo(path, line);

    expect(scrolls).toEqual([{ element: getHeader(path), options: { block: "center" } }]);
    expect(document.activeElement).toBe(getHeader(path));
    expect(getHeader(path).parentElement!.style.border).toContain("var(--accent)");
  });

  it("doesn't jump again when the file is closed and opened, but does for a new jump to the same line", () => {
    const viewer = renderJumping();
    viewer.jumpTo("src/long.ts", 11);
    viewer.clearJump();

    fireEvent.click(getHeader("src/long.ts"));
    expect(screen.queryByText("long second")).not.toBeInTheDocument();
    fireEvent.click(getHeader("src/long.ts"));

    expect(scrolls).toHaveLength(1);
    expect(viewer.onJumpDone).toHaveBeenCalledTimes(1);

    fireEvent.click(getHeader("src/long.ts"));
    viewer.jumpTo("src/long.ts", 11);

    expect(screen.getByText("long second")).toBeInTheDocument();
    expect(scrolls).toHaveLength(2);
  });
});
