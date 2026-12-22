import { ConventionsView } from "./_components/ConventionsView";

interface IConventionsPageProps {
  params: Promise<{ repoId: string }>;
}

/* Route: /repos/:repoId/conventions (Conventions extractor). The key resets the
   open modal and editors when another repo is picked. */
export default async function ConventionsPage({ params }: IConventionsPageProps) {
  const { repoId } = await params;

  return <ConventionsView key={repoId} repoId={repoId} />;
}
