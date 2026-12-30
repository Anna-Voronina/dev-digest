import React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { IDiffJump } from "../types";

/**
 * The page's jump to a file of Files changed. It is page state and not part of the URL,
 * so a reload doesn't jump again.
 */
export function useDiffJump(): {
  jump: IDiffJump | null;
  openFile: (path: string, line: number | null) => void;
  clearJump: () => void;
} {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [jump, setJump] = React.useState<IDiffJump | null>(null);

  const openFile = (path: string, line: number | null) => {
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set("tab", "diff");

    // A new object each time, so the same item can be opened again.
    setJump({ path, line });
    // `push`, so the browser's Back button returns to where the user was.
    router.push(`${pathname}?${nextParams.toString()}`, { scroll: false });
  };

  const clearJump = () => {
    setJump(null);
  };

  return { jump, openFile, clearJump };
}
