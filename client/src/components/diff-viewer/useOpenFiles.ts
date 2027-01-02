/* useOpenFiles — which files of a DiffViewer are open. Call it above the viewer and
   pass the result in to control the files from outside, such as with a "collapse all". */
import React from "react";
import type { PrFile } from "@/lib/types";
import type { IDiffJump } from "@/domains/reviews/types";
import { AUTO_EXPAND_MAX_LINES } from "./constants";

export interface IOpenFiles {
  isFileOpen: (file: PrFile) => boolean;
  toggleFile: (file: PrFile) => void;
  /** Opens or closes all the given files, also long ones. */
  setFilesOpen: (files: PrFile[], isOpen: boolean) => void;
}

/** A new `jump` opens its file, also a long one or one the user closed. */
export function useOpenFiles(isExpandedByDefault = false, jump: IDiffJump | null = null): IOpenFiles {
  // Only the files the user opened or closed; the rest follow the default.
  const [choicesByPath, setChoicesByPath] = React.useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [handledJump, setHandledJump] = React.useState<IDiffJump | null>(null);

  // Set while rendering, so the file is already open when its card mounts.
  if (jump && jump !== handledJump) {
    setHandledJump(jump);
    setChoicesByPath((previousChoices) => {
      return new Map(previousChoices).set(jump.path, true);
    });
  }

  const isFileOpen = (file: PrFile) => {
    const isOpenByDefault = isExpandedByDefault || file.additions + file.deletions <= AUTO_EXPAND_MAX_LINES;

    return choicesByPath.get(file.path) ?? isOpenByDefault;
  };

  const setFilesOpen = (files: PrFile[], isOpen: boolean) => {
    setChoicesByPath((previousChoices) => {
      const nextChoices = new Map(previousChoices);

      for (const file of files) {
        nextChoices.set(file.path, isOpen);
      }

      return nextChoices;
    });
  };

  const toggleFile = (file: PrFile) => {
    setFilesOpen([file], !isFileOpen(file));
  };

  return { isFileOpen, toggleFile, setFilesOpen };
}
