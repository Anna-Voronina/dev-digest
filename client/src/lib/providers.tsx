/* providers.tsx — client provider stack: React Query + Theme + active Repo. */
"use client";

import React from "react";
import {
  QueryClient,
  QueryClientProvider,
  QueryCache,
  MutationCache,
} from "@tanstack/react-query";
import { ThemeProvider } from "./theme";
import { RepoProvider } from "./repo-context";
import { ToastProvider, notify } from "./toast";
import { ApiError } from "./api";
import {
  shouldToastFetchError,
  shouldToastMutationError,
  shouldToastQueryError,
} from "./mutation-errors";

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return "Something went wrong";
}

/** The app's query client. Exported so its global error rules can be tested. */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
      },
    },
    // Global error surfacing (errors anywhere → toast). Mutations toast
    // (they are user actions). Queries only toast on network/5xx — expected 4xx like a 404
    // "no tour yet" stay silent for inline empty states. Neither toasts when its page shows the error itself.
    queryCache: new QueryCache({
      onError: (err, query) => {
        const status = err instanceof ApiError ? err.status : 500;

        const isShownByPage =
          !shouldToastQueryError(query.meta) || !shouldToastFetchError(query.state.fetchMeta);

        if (!isShownByPage && (status === 0 || status >= 500)) {
          notify.error(errorMessage(err));
        }
      },
    }),
    mutationCache: new MutationCache({
      onError: (err, _variables, _context, mutation) => {
        if (shouldToastMutationError(mutation.meta)) {
          notify.error(errorMessage(err));
        }
      },
    }),
  });
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [qc] = React.useState(createQueryClient);
  return (
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <ToastProvider>
          <RepoProvider>{children}</RepoProvider>
        </ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
