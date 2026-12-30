import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ProjectDocument } from "@devdigest/shared";

/**
 * The document kept in `?doc=`; without one, or with a path that isn't in the list, the
 * first one. Null without documents.
 */
export function useSelectedDocument(documents: ProjectDocument[]) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const requestedPath = searchParams.get("doc");
  const requestedDocument = documents.find((document) => {
    return document.path === requestedPath;
  });
  const selectedDocument = requestedDocument ?? documents[0] ?? null;

  const selectDocument = (path: string) => {
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set("doc", path);
    router.replace(`${pathname}?${nextParams.toString()}`);
  };

  return { selectedDocument, selectDocument };
}
