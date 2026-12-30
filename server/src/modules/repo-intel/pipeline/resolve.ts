/**
 * repo-intel pipeline — the reference resolution step, whose failure doesn't stop
 * the run: the index is saved as `partial` with the other data.
 */
import type { IndexLogger } from '../types.js';

/** The one repository method this step needs. */
interface ReferenceResolver {
  resolveReferences(repoId: string, opts: { reset: boolean }): Promise<void>;
}

/** Postgres `query_canceled`, which the statement timeout raises. */
const QUERY_CANCELED = '57014';

/** Drizzle keeps the database's error in `cause`. */
function isCanceled(error: unknown): boolean {
  const { code, cause } = error as { code?: unknown; cause?: { code?: unknown } };

  return code === QUERY_CANCELED || cause?.code === QUERY_CANCELED;
}

/**
 * Resolve the references and return why that failed, or `undefined`. The reason
 * is saved with the index state, so it is our own text: the database's error
 * quotes the query. The original goes to the log.
 */
export async function tryResolveReferences(
  repository: ReferenceResolver,
  repoId: string,
  opts: { reset: boolean },
  logger?: IndexLogger,
): Promise<string | undefined> {
  try {
    await repository.resolveReferences(repoId, opts);

    return undefined;
  } catch (error) {
    logger?.error({ err: error, repoId }, 'repo-intel: reference resolution failed');

    return isCanceled(error)
      ? 'Resolving the references took too long'
      : "The references couldn't be resolved";
  }
}
