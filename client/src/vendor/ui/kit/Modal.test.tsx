/* Modal: its name, where the focus goes, what Tab and Escape do, and the two sizes. */
import { createPortal } from "react-dom";
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Modal } from "./Modal";

afterEach(() => {
  cleanup();
});

function createDialog(children: React.ReactNode, onClose?: () => void, closeOnEscape?: boolean) {
  return (
    <Modal title="Create agent" onClose={onClose} closeOnEscape={closeOnEscape}>
      {children}
    </Modal>
  );
}

describe("Modal", () => {
  it("is named by its title, takes the focus and gives it back on closing", () => {
    const opener = document.createElement("button");
    document.body.appendChild(opener);
    opener.focus();

    const view = render(createDialog(<input aria-label="Name" />));

    expect(screen.getByRole("dialog", { name: "Create agent" })).toHaveFocus();
    view.unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it("leaves the focus on a child that already has it", () => {
    render(createDialog(<input aria-label="Name" autoFocus />));

    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("keeps Tab and Shift+Tab inside", () => {
    render(createDialog(<button>Save</button>, vi.fn()));
    const first = screen.getByRole("button", { name: "Close" });
    const last = screen.getByRole("button", { name: "Save" });

    last.focus();
    expect(fireEvent.keyDown(last, { key: "Tab" })).toBe(false);
    expect(first).toHaveFocus();

    expect(fireEvent.keyDown(first, { key: "Tab", shiftKey: true })).toBe(false);
    expect(last).toHaveFocus();
  });

  it("keeps the focus on the dialog when nothing inside can take it", () => {
    render(createDialog(<p>Saving</p>));
    const dialog = screen.getByRole("dialog");

    expect(fireEvent.keyDown(dialog, { key: "Tab" })).toBe(false);
    expect(dialog).toHaveFocus();
  });

  it("leaves the keys of a menu in a portal to the menu", () => {
    const onClose = vi.fn();
    render(createDialog(createPortal(<input aria-label="Search" />, document.body), onClose, true));
    const search = screen.getByRole("textbox", { name: "Search" });
    search.focus();

    expect(fireEvent.keyDown(search, { key: "Tab" })).toBe(true);
    fireEvent.keyDown(search, { key: "Escape" });

    expect(search).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape only with `closeOnEscape`", () => {
    const onClose = vi.fn();
    const view = render(createDialog(<p>Form</p>, onClose));

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    view.rerender(createDialog(<p>Form</p>, onClose, true));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps its width unless the size is full", () => {
    render(createDialog(<p>Form</p>));
    expect(screen.getByRole("dialog").style.width).toBe("720px");
    cleanup();

    render(
      <Modal size="full" title="Graph">
        <p>Graph</p>
      </Modal>,
    );

    expect(screen.getByRole("dialog").style.width).toBe("auto");
    expect(screen.getByRole("dialog").style.maxHeight).toBe("100%");
  });
});
