/* CopyStateDot — the state of the local copy as a color: a re-sync runs, the last one
   failed or timed out, or all is well. The button and ResyncError say the same as text. */
"use client";

import { useIsResyncingRepoIntel, useLastResyncError } from "@/lib/hooks/repo-intel";

interface ICopyStateDotProps {
  repoId: string;
}

export function CopyStateDot({ repoId }: ICopyStateDotProps) {
  const isResyncing = useIsResyncingRepoIntel(repoId);
  const error = useLastResyncError(repoId);
  const settledColor = error ? "bg-warn" : "bg-ok";

  return (
    // As tall as one line of the text, so the dot stays next to its first line.
    <span aria-hidden="true" className="flex h-[1lh] shrink-0 items-center">
      <span className={`size-2 rounded-full ${isResyncing ? "bg-accent" : settledColor}`} />
    </span>
  );
}
