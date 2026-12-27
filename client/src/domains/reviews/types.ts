import type { PrFile, SmartDiffRole } from "@devdigest/shared";

/** One role's files, in the PR's order. */
export interface IFileGroup {
  role: SmartDiffRole;
  files: PrFile[];
}
