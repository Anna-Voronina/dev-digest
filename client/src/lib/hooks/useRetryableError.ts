import React from "react";

interface IRetryableQuery {
  error: Error | null;
  errorUpdateCount: number;
  refetch: () => Promise<unknown>;
}

/**
 * A retry of a query without data puts it back into loading and drops its error. This
 * keeps the retried error until the answer is there, so its message and button stay.
 */
export function useRetryableError({ error, errorUpdateCount, refetch }: IRetryableQuery) {
  const [retriedError, setRetriedError] = React.useState<Error | null>(null);

  // A query that never failed, such as another PR's, doesn't take over the old error.
  const shownError = error ?? (errorUpdateCount > 0 ? retriedError : null);

  const retry = () => {
    setRetriedError(shownError);
    void refetch();
  };

  return { shownError, retry };
}
