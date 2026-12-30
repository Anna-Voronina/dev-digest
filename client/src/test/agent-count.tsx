/* Stands for the "Used by N agents" that another part of the app shows, so a test can
   see whether the documents of the active repository are loaded again. */
import { useDocuments } from "@/domains/project-context/queries";
import { useActiveRepo } from "@/lib/repo-context";

export function AgentCount() {
  const { activeRepo } = useActiveRepo();
  const { data } = useDocuments(activeRepo?.id ?? "");

  return <p>{data ? `Used by ${data.documents[0]!.agent_count}` : "No documents yet"}</p>;
}
