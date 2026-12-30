/* BreakablePath — a path or folder that wraps after a "/" or "-", and inside a part
   only when that part is wider than its box. <wbr> adds no characters to the text. */
import { Fragment } from "react";
import { splitPathAtBreaks } from "@/domains/project-context/utils";

interface IBreakablePathProps {
  path: string;
}

export function BreakablePath({ path }: IBreakablePathProps) {
  const parts = splitPathAtBreaks(path);

  return (
    <span className="[overflow-wrap:anywhere]">
      {parts.map((part, index) => (
        // The parts of one path never change their order, and a part can repeat.
        <Fragment key={`${index}:${part}`}>
          {index > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
