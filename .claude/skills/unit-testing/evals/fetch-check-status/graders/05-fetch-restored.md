---
# The fetch stub is removed in afterEach, afterAll or onTestFinished, with the call that fits how it was made.
type: code
check: fetch-restored
---

`checkFetchRestored` in `test-file.mjs`. `vi.stubGlobal` needs `vi.unstubAllGlobals`, and `vi.spyOn` needs `vi.restoreAllMocks` or `mockRestore`.
