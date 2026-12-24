import { describe, it, expect } from "vitest";
import { SHOWS_OWN_ERROR_META, shouldToastMutationError } from "./mutation-errors";

describe("shouldToastMutationError", () => {
  it("toasts every failed mutation except one whose page shows the error itself", () => {
    expect(shouldToastMutationError(undefined)).toBe(true);
    expect(shouldToastMutationError({})).toBe(true);
    expect(shouldToastMutationError({ showsOwnError: false })).toBe(true);
    expect(shouldToastMutationError(SHOWS_OWN_ERROR_META)).toBe(false);
  });
});
