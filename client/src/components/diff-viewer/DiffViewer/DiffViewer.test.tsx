import { describe, it, expect, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
