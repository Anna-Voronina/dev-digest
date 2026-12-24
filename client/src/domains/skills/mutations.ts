import { useIsMutating, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Skill } from "@devdigest/shared";
import { ApiError } from "@/lib/api";
import { forgetDeletedData } from "@/lib/query-cache";
import { getSkillQueryOptions, getSkillsQueryOptions, getSkillVersionsBaseKey } from "./queries";
import {
  checkSkillInjection,
  createSkill,
  deleteSkill,
  previewSkillImport,
  previewSkillUrlImport,
  restoreSkillVersion,
  updateSkill,
} from "./service";
import type { ISkillVersionVariables, IUpdateSkillVariables } from "./types";
import { hasTextChange } from "./utils";

const CHANGE_SKILL_MUTATION_KEY = ["change-skill"] as const;

function getCheckMutationKey(skillId: string) {
  return ["check-skill", skillId] as const;
}

interface ISkillMutationOptions {
  /** Runs after the change is saved, e.g. to refresh agent data that embeds skills. */
  onChanged?: () => void;
}

function storeSavedSkill(queryClient: QueryClient, skill: Skill) {
  queryClient.setQueryData(getSkillQueryOptions(skill.id).queryKey, skill);
  queryClient.invalidateQueries({ queryKey: getSkillsQueryOptions().queryKey });
  queryClient.invalidateQueries({ queryKey: getSkillVersionsBaseKey(skill.id) });
}

/** A 409 means the skill on screen is outdated, e.g. it was flagged in another tab: load the current one. */
function reloadOutdatedSkill(queryClient: QueryClient, skillId: string, error: Error, onChanged?: () => void) {
  if (!(error instanceof ApiError) || error.status !== 409) {
    return;
  }

  queryClient.invalidateQueries({ queryKey: getSkillQueryOptions(skillId).queryKey });
  queryClient.invalidateQueries({ queryKey: getSkillsQueryOptions().queryKey });
  queryClient.invalidateQueries({ queryKey: getSkillVersionsBaseKey(skillId) });
  onChanged?.();
}

export function useCreateSkill() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: createSkill,
    onSuccess: (skill) => {
      queryClient.setQueryData(getSkillQueryOptions(skill.id).queryKey, skill);

      return queryClient.invalidateQueries({ queryKey: getSkillsQueryOptions().queryKey });
    },
  });
}

/** Saves any subset of a skill's fields, including the global `enabled` switch. */
export function useUpdateSkill({ onChanged }: ISkillMutationOptions = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: CHANGE_SKILL_MUTATION_KEY,
    mutationFn: updateSkill,
    onSuccess: (skill) => {
      storeSavedSkill(queryClient, skill);
      onChanged?.();
    },
    onError: (error, { id }) => {
      reloadOutdatedSkill(queryClient, id, error, onChanged);
    },
  });
}

/** Saves an older version's body as a new version. */
export function useRestoreSkillVersion({ onChanged }: ISkillMutationOptions = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: CHANGE_SKILL_MUTATION_KEY,
    mutationFn: restoreSkillVersion,
    onSuccess: (skill) => {
      storeSavedSkill(queryClient, skill);
      onChanged?.();
    },
    onError: (error, { id }) => {
      reloadOutdatedSkill(queryClient, id, error, onChanged);
    },
  });
}

/**
 * True while new text of this skill is being saved or restored, also after switching tabs.
 * It can take a while, because the server checks the text first.
 */
export function useIsSavingSkillText(skillId: string): boolean {
  const savingCount = useIsMutating({
    mutationKey: CHANGE_SKILL_MUTATION_KEY,
    predicate: (mutation) => {
      const variables = mutation.state.variables as IUpdateSkillVariables | ISkillVersionVariables | undefined;

      return variables?.id === skillId && (!("patch" in variables) || hasTextChange(variables.patch));
    },
  });

  return savingCount > 0;
}

/** Runs the injection check on a saved skill. */
export function useCheckSkillInjection(skillId: string, { onChanged }: ISkillMutationOptions = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: getCheckMutationKey(skillId),
    mutationFn: () => {
      return checkSkillInjection(skillId);
    },
    onSuccess: (skill) => {
      storeSavedSkill(queryClient, skill);
      onChanged?.();
    },
    onError: (error) => {
      reloadOutdatedSkill(queryClient, skillId, error, onChanged);
    },
  });
}

/** True while this skill is being checked, whichever button started it. */
export function useIsCheckingSkill(skillId: string): boolean {
  return useIsMutating({ mutationKey: getCheckMutationKey(skillId) }) > 0;
}

export function useDeleteSkill({ onChanged }: ISkillMutationOptions = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteSkill,
    onSuccess: (_result, id) => {
      forgetDeletedData(queryClient, getSkillQueryOptions(id).queryKey);
      forgetDeletedData(queryClient, getSkillVersionsBaseKey(id));
      queryClient.invalidateQueries({ queryKey: getSkillsQueryOptions().queryKey });
      onChanged?.();
    },
  });
}

/** Asks the server what an uploaded file contains. Saves nothing and touches no cache. */
export function usePreviewSkillImport() {
  return useMutation({
    mutationFn: previewSkillImport,
  });
}

/** Asks the server what a link contains. Saves nothing and touches no cache. */
export function usePreviewSkillUrlImport() {
  return useMutation({
    mutationFn: previewSkillUrlImport,
  });
}
