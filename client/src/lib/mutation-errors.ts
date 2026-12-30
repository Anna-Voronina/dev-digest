/* mutation-errors.ts — whether a failed mutation or query gets the global error toast.
   One whose page shows the error itself sets `meta.showsOwnError`,
   so the message isn't shown twice. */
import type { MutationMeta, QueryMeta } from "@tanstack/react-query";

/** Set in a mutation's or a query's `meta` when its page shows the error itself. */
export const SHOWS_OWN_ERROR_META = { showsOwnError: true } as const;

export function shouldToastMutationError(meta: MutationMeta | undefined): boolean {
  return meta?.showsOwnError !== true;
}

export function shouldToastQueryError(meta: QueryMeta | undefined): boolean {
  return meta?.showsOwnError !== true;
}
