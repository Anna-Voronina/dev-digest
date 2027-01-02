import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { router, setAddress } from "@/test/navigation";
import { useDiffJump } from "./useDiffJump";

vi.mock("next/navigation", async () => (await import("@/test/navigation")).navigationModule);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useDiffJump", () => {
  it("opens Files changed with a new history entry and keeps the other parameters (AC-18, AC-60)", () => {
    setAddress("/repos/r1/pulls/482?order=original&tab=overview");
    const { result } = renderHook(() => useDiffJump());

    act(() => {
      result.current.openFile("src/a.ts", 12);
    });

    expect(result.current.jump).toEqual({ path: "src/a.ts", line: 12 });
    // `push`, not `replace`, or the Back button wouldn't return to Overview.
    expect(router.push).toHaveBeenCalledWith("/repos/r1/pulls/482?order=original&tab=diff", { scroll: false });
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("gives a new jump for the same item, and forgets it when cleared (AC-19)", () => {
    setAddress("/repos/r1/pulls/482");
    const { result } = renderHook(() => useDiffJump());

    act(() => {
      result.current.openFile("src/a.ts", null);
    });
    const first = result.current.jump;
    act(() => {
      result.current.openFile("src/a.ts", null);
    });

    expect(result.current.jump).toEqual(first);
    expect(result.current.jump).not.toBe(first);

    act(() => {
      result.current.clearJump();
    });

    expect(result.current.jump).toBeNull();
  });
});
