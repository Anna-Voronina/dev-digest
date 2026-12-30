import { useInvalidateAgentSkills } from "@/domains/agents/queries";
import { useInvalidateProjectContext } from "@/domains/project-context/queries";
import { useActiveRepo } from "@/lib/repo-context";

/**
 * Marks stale what depends on a skill: the agents that embed it, and the documents of the
 * active repository, which count the agents that get one through a skill. Call it after a
 * skill is changed, switched or deleted.
 */
export function useInvalidateSkillUsers() {
  const { activeRepo } = useActiveRepo();
  const invalidateAgentSkills = useInvalidateAgentSkills();
  const invalidateProjectContext = useInvalidateProjectContext(activeRepo?.id ?? null);

  return () => {
    invalidateAgentSkills();
    void invalidateProjectContext();
  };
}
