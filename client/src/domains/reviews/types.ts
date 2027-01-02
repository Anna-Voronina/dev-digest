import type { PrFile, SmartDiffRole } from "@devdigest/shared";

/** One role's files, in the PR's order. */
export interface IFileGroup {
  role: SmartDiffRole;
  files: PrFile[];
}

/** A file of the diff to open, and the line of its new version to scroll to, if any. */
export interface IDiffJump {
  path: string;
  line: number | null;
}
