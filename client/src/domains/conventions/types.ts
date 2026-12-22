import type { UpdateConventionInput } from "@devdigest/shared";

/** What the update mutation takes: the convention id and the fields to change. */
export interface IUpdateConventionVariables {
  id: string;
  patch: UpdateConventionInput;
}
