/* DocumentTextSkeleton — the loading shape of a document's text: a title and some lines. */
import { Skeleton } from "@devdigest/ui";

/** Different widths, so the lines read as text. */
const LINE_WIDTHS = ["100%", "94%", "98%", "72%", "100%", "88%", "96%", "54%"];

export function DocumentTextSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton width="40%" height={24} style={{ marginBottom: 8 }} />
      {LINE_WIDTHS.map((width, index) => {
        return <Skeleton key={index} width={width} height={13} />;
      })}
    </div>
  );
}
