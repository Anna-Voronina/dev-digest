/* mutation-errors.ts — whether a failed mutation or query gets the global error toast.
   One whose page shows the error itself sets `meta.showsOwnError`,
   so the message isn't shown twice. */
import type { MutationMeta, QueryMeta } from "@tanstack/react-query";

/** Set in a mutation's or a query's `meta` when its page shows the error itself. */
export const SHOWS_OWN_ERROR_META = { showsOwnError: true } as const;

/**
 * For a reload whose failure gets no toast because the page already shows why. It marks that
 * one fetch and not the query, so a later failed load shows its toast as usual.
 * React Query's types don't list `meta` for a reload, but `refetchQueries` passes it on to the
 * fetch, which keeps it as `fetchMeta`. `cancelRefetch` is the default value, there only so that
 * the object fits the type.
 */
export const SILENT_RELOAD_OPTIONS = { cancelRefetch: true, meta: SHOWS_OWN_ERROR_META } as const;

/** `fetchMeta` is the `meta` of one fetch, such as the one of `SILENT_RELOAD_OPTIONS`. */
export function shouldToastFetchError(fetchMeta: object | null): boolean {
  return !(fetchMeta && "showsOwnError" in fetchMeta && fetchMeta.showsOwnError === true);
}

export function shouldToastMutationError(meta: MutationMeta | undefined): boolean {
  return meta?.showsOwnError !== true;
}

export function shouldToastQueryError(meta: QueryMeta | undefined): boolean {
  return meta?.showsOwnError !== true;
}
