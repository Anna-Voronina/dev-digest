import { createHash } from 'node:crypto';

/**
 * Identifies the version of a PR an intent was generated from: it changes with
 * the title, the description or the newest commit. A missing and an empty
 * description count as the same.
 */
export function calculatePrVersionHash({
  title,
  body,
  headSha,
}: {
  title: string;
  body: string | null;
  headSha: string;
}): string {
  return createHash('sha256')
    .update(JSON.stringify([title, body ?? '', headSha]))
    .digest('hex');
}
