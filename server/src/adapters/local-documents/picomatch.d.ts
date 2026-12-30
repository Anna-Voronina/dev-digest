/** `picomatch` ships no types. Only the one function we use is declared. */
declare module 'picomatch' {
  /** Returns a test for paths that match any of the globs. */
  export default function picomatch(
    globs: string[],
    options?: { dot?: boolean },
  ): (path: string) => boolean;
}
