/* useOpenFiles — which files of a DiffViewer are open. Call it above the viewer and
   pass the result in to control the files from outside, such as with a "collapse all". */
import React from "react";
import type { PrFile } from "@/lib/types";
import { AUTO_EXPAND_MAX_LINES } from "./constants";

export interface IOpenFiles {
  isFileOpen: (file: PrFile) => boolean;
  toggleFile: (file: PrFile) => void;
  /** Opens or closes all the given files, also long ones. */
  setFilesOpen: (files: PrFile[], isOpen: boolean) => void;
}

export function useOpenFiles(isExpandedByDefault = false): IOpenFiles {
  // Only the files the user opened or closed; the rest follow the default.
  const [choicesByPath, setChoicesByPath] = React.useState<ReadonlyMap<string, boolean>>(() => new Map());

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
