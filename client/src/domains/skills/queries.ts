import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchSkill, fetchSkills, fetchSkillVersion, fetchSkillVersions } from "./service";

export function getSkillsQueryOptions() {
  return queryOptions({
    queryKey: ["skills"],
    queryFn: () => {
      return fetchSkills();
    },
  });
}

export function getSkillQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["skill", id],
    queryFn: () => {
      return fetchSkill(id);
    },
    enabled: Boolean(id),
  });
}

/** Start of every version key of a skill; refreshes its list and its opened versions at once. */
export function getSkillVersionsBaseKey(id: string) {
  return ["skill-versions", id] as const;
}

export function getSkillVersionsQueryOptions(id: string) {
  return queryOptions({
    queryKey: [...getSkillVersionsBaseKey(id), "list"],
    queryFn: () => {
      return fetchSkillVersions(id);
    },
  });
}

export function getSkillVersionQueryOptions(id: string, version: number) {
  return queryOptions({
    queryKey: [...getSkillVersionsBaseKey(id), version],
    queryFn: () => {
      return fetchSkillVersion({ id, version });
    },
  });
}

export function useSkills() {
  return useQuery(getSkillsQueryOptions());
}

export function useSkill(id: string) {
  return useQuery(getSkillQueryOptions(id));
}

/** A skill's version history, newest first, without the bodies. */
export function useSkillVersions(id: string) {
  return useQuery(getSkillVersionsQueryOptions(id));
}

/** One version of a skill, with its body. */
export function useSkillVersion(id: string, version: number) {
  return useQuery(getSkillVersionQueryOptions(id, version));
}

/** Marks the skills list stale, e.g. after an agent's links change its agent counts. */
export function useInvalidateSkills() {
  const queryClient = useQueryClient();

  return () => {
    return queryClient.invalidateQueries({ queryKey: getSkillsQueryOptions().queryKey });
  };
}
