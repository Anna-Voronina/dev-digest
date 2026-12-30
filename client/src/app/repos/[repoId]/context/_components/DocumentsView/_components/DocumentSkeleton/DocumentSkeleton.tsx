/* DocumentSkeleton — the right column while the list of documents loads: the shape of a
   document's header, of its bar and of its text. */
import { Skeleton } from "@devdigest/ui";
import { DocumentTextSkeleton } from "@/app/_components/DocumentTextSkeleton";

export function DocumentSkeleton() {
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-6 py-3">
        <div className="flex items-start gap-3">
          <Skeleton width={164} height={20} />
          <Skeleton width={55} height={20} />
        </div>
        <div className="ml-auto">
          <Skeleton width={224} height={27} />
        </div>
      </div>

      <div className="flex min-h-[50px] shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-bg-surface px-6 py-2">
        <Skeleton width={114} height={33} />
        <Skeleton width={200} />
      </div>

      <div className="min-h-0 flex-1 overflow-hidden p-6">
        <div className="max-w-[680px]">
          <DocumentTextSkeleton />
        </div>
      </div>
    </>
  );
}
