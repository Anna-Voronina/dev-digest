import { useCallback, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ProjectDocument } from "@devdigest/shared";

/**
 * The document kept in `?doc=`. Without one, the first document, which is then written
 * there, so that a reload of the list keeps it. With a path that isn't in the list, the
 * first document too, but the address stays, so that the named one opens again when a
 * later reload has it. Null without documents.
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
  const selectedPath = selectedDocument?.path ?? null;

  // `replace`, so "Back" doesn't return to the address without the document.
  const selectDocument = useCallback(
    (path: string) => {
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.set("doc", path);
      router.replace(`${pathname}?${nextParams.toString()}`);
    },
    [router, pathname, searchParams],
  );

  useEffect(() => {
    if (selectedPath !== null && requestedPath === null) {
      selectDocument(selectedPath);
    }
  }, [selectedPath, requestedPath, selectDocument]);

  return { selectedDocument, selectDocument };
}
