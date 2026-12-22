import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Skill } from "@devdigest/shared";
import { getSkillQueryOptions, getSkillsQueryOptions, getSkillVersionsBaseKey } from "./queries";
import { createSkill, deleteSkill, previewSkillImport, restoreSkillVersion, updateSkill } from "./service";

interface ISkillMutationOptions {
  /** Runs after the change is saved, e.g. to refresh agent data that embeds skills. */
  onChanged?: () => void;
}

function storeSavedSkill(queryClient: QueryClient, skill: Skill) {
  queryClient.setQueryData(getSkillQueryOptions(skill.id).queryKey, skill);
  queryClient.invalidateQueries({ queryKey: getSkillsQueryOptions().queryKey });
  queryClient.invalidateQueries({ queryKey: getSkillVersionsBaseKey(skill.id) });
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
    mutationFn: updateSkill,
    onSuccess: (skill) => {
      storeSavedSkill(queryClient, skill);
      onChanged?.();
    },
  });
}

/** Saves an older version's body as a new version. */
export function useRestoreSkillVersion({ onChanged }: ISkillMutationOptions = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: restoreSkillVersion,
    onSuccess: (skill) => {
      storeSavedSkill(queryClient, skill);
      onChanged?.();
    },
  });
}

export function useDeleteSkill({ onChanged }: ISkillMutationOptions = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteSkill,
    onSuccess: (_result, id) => {
      queryClient.removeQueries({ queryKey: getSkillQueryOptions(id).queryKey });
      queryClient.removeQueries({ queryKey: getSkillVersionsBaseKey(id) });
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
