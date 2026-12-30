/* DocumentPathTitle — a document's path as a title, after an icon in the color of its type.
   The icon says nothing to a screen reader: the type badge says the type as text. */
import type { DocumentType } from "@devdigest/shared";
import { Icon } from "@devdigest/ui";
import { BreakablePath } from "@/app/_components/BreakablePath";
import { DOCUMENT_TYPE_COLORS } from "@/domains/project-context/constants";

interface IDocumentPathTitleProps {
  path: string;
  type: DocumentType;
}

export function DocumentPathTitle({ path, type }: IDocumentPathTitleProps) {
  return (
    <span className="mono flex min-w-0 items-start gap-2">
      {/* As high as one line, so the icon stays next to the first one. */}
      <span className="flex h-[1lh] shrink-0 items-center" style={{ color: DOCUMENT_TYPE_COLORS[type] }}>
        <Icon.FileText size={16} aria-hidden />
      </span>
      <span className="min-w-0">
        <BreakablePath path={path} />
      </span>
    </span>
  );
}
