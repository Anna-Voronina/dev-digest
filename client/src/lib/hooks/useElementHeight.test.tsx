import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useElementHeight } from "./useElementHeight";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Probe() {
  const { ref, height } = useElementHeight();

  return <div ref={ref}>height {height}</div>;
}

describe("useElementHeight", () => {
  it("reports each new height, rounded down, and disconnects on unmount", () => {
    let report = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          report = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    const { unmount } = render(<Probe />);
    expect(screen.getByText("height 0")).toBeInTheDocument();

    measure.mockReturnValue({ height: 57.8 } as DOMRect);
    act(() => {
      report();
    });
    expect(screen.getByText("height 57")).toBeInTheDocument();

    measure.mockReturnValue({ height: 92 } as DOMRect);
    act(() => {
      report();
    });
    expect(screen.getByText("height 92")).toBeInTheDocument();
    expect(disconnect).not.toHaveBeenCalled();

    unmount();

    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
