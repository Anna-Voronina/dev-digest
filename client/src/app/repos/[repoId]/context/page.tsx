import { DocumentsView } from "./_components/DocumentsView";

interface IProjectContextPageProps {
  params: Promise<{ repoId: string }>;
}

/* Route: /repos/:repoId/context (Project Context). The key resets the search
   when another repo is picked. */
export default async function ProjectContextPage({ params }: IProjectContextPageProps) {
  const { repoId } = await params;

  return <DocumentsView key={repoId} repoId={repoId} />;
}
