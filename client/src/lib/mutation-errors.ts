/* mutation-errors.ts — whether a failed mutation gets the global error toast.
   A mutation whose page shows the error itself sets `meta.showsOwnError`,
   so the message isn't shown twice. */
import type { MutationMeta } from "@tanstack/react-query";

/** Set in a mutation's `meta` when its page shows the error itself. */
export const SHOWS_OWN_ERROR_META = { showsOwnError: true } as const;

export function shouldToastMutationError(meta: MutationMeta | undefined): boolean {
  return meta?.showsOwnError !== true;
}
