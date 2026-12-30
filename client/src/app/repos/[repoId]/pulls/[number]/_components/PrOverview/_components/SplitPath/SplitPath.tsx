/* SplitPath — a file's name in accent text, then its folder in muted text, both in
   monospace. A file in the root has no folder. */
"use client";

import { BreakablePath } from "@devdigest/ui";
import { getFileName, getFolder } from "@/domains/project-context/utils";

interface ISplitPathProps {
  path: string;
  /** Shown after the file's name. */
  line?: number;
  /** For the name only, such as its weight and its underline. */
  nameClassName?: string;
}

export function SplitPath({ path, line, nameClassName = "" }: ISplitPathProps) {
  const fileName = getFileName(path);
  const folder = getFolder(path);

  return (
    <span className="mono [overflow-wrap:anywhere]">
      <span className={`text-accent-text ${nameClassName}`}>
        <BreakablePath path={line === undefined ? fileName : `${fileName}:${line}`} />
      </span>
      {folder && (
        <>
          {" "}
          <span className="ml-1 text-xs text-text-muted">
            <BreakablePath path={`${folder}/`} />
          </span>
        </>
      )}
    </span>
  );
}
