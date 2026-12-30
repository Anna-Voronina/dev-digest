/* FileBox — the box of a caller file in the graph: its path, with one line per caller inside. */
"use client";

import { useTranslations } from "next-intl";
import { BLAST_BOX_CLASS, BLAST_FADED_CLASS, BLAST_GRAPH_SIZES } from "@/domains/blast/constants";
import type { IBlastBoxState, IBlastFileBox, IBlastRect } from "@/domains/blast/types";
import { githubBlobUrl } from "@/lib/github-urls";

/** With `!`, because the global `a` rule sets the color and removes the underline, and wins over a class. */
const LINK_CLASS =
  "hover:text-accent-text! hover:underline! focus-visible:text-accent-text! focus-visible:underline!";

interface IFileBoxProps extends IBlastBoxState {
  fileBox: IBlastFileBox;
  rects: Map<string, IBlastRect>;
  repoFullName: string | null;
  indexedSha: string | null;
}

export function FileBox({ fileBox, rects, repoFullName, indexedSha, isFaded, onHover, onFocus }: IFileBoxProps) {
  const t = useTranslations("blast");
  const { id, file, callers } = fileBox;
  const rect = rects.get(id)!;
  const isFileFaded = isFaded(id);
  const linkTarget = indexedSha && repoFullName ? { repoFullName, indexedSha } : null;

  // The end of a path says the most, so only the folders are cut.
  const nameStart = Math.max(file.lastIndexOf("/"), 0);
  const path = (
    <>
      <span className="truncate">{file.slice(0, nameStart)}</span>
      <span className="max-w-full shrink-0 truncate">{file.slice(nameStart)}</span>
    </>
  );
  const headerProps = {
    title: file,
    "aria-label": t("graph.box.file", { name: file }),
    onFocus: () => onFocus(id),
    onBlur: () => onFocus(null),
    className: "mono flex h-full min-w-0 scroll-mt-20 items-center px-3 text-xs text-text-muted",
  };

  return (
    <div
      onMouseEnter={() => onHover(id)}
      onMouseLeave={() => onHover(null)}
      className={`${BLAST_BOX_CLASS} border-violet ${isFileFaded ? BLAST_FADED_CLASS : ""}`}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
    >
      {/* The rows are placed inside the 1px border. */}
      <div style={{ height: BLAST_GRAPH_SIZES.fileHeaderHeight - 1 }}>
        {linkTarget ? (
          <a
            {...headerProps}
            href={githubBlobUrl(linkTarget.repoFullName, linkTarget.indexedSha, file)}
            target="_blank"
            rel="noopener noreferrer"
            className={`${headerProps.className} ${LINK_CLASS}`}
          >
            {path}
          </a>
        ) : (
          <div {...headerProps} role="group" tabIndex={0}>
            {path}
          </div>
        )}
      </div>

      {callers.map((caller) => {
        const callerRect = rects.get(caller.id)!;
        const text = (
          <>
            <span className="truncate">{caller.name}</span>
            <span className="flex shrink-0 items-center gap-2 text-xs text-text-muted">
              {caller.isTest && <span>{t("testMark")}</span>}
              <span>:{caller.line}</span>
            </span>
          </>
        );
        const callerProps = {
          title: `${caller.name} — ${caller.file}:${caller.line}`,
          "aria-label": t("graph.box.caller", { name: `${caller.name}, ${caller.file}:${caller.line}` }),
          className: "mono flex h-full scroll-mt-20 items-center justify-between gap-3 px-3 text-[13px] text-text-primary",
        };

        return (
          <div
            key={caller.id}
            onMouseEnter={() => onHover(caller.id)}
            // The pointer is then still on the file, which gets no new `mouseenter`.
            onMouseLeave={() => onHover(id)}
            onFocus={() => onFocus(caller.id)}
            onBlur={() => onFocus(null)}
            // A faded file fades its callers already.
            className={`absolute inset-x-0 transition-opacity duration-150 ${
              !isFileFaded && isFaded(caller.id) ? BLAST_FADED_CLASS : ""
            }`}
            style={{ top: callerRect.y - rect.y - 1, height: callerRect.height }}
          >
            {linkTarget ? (
              <a
                {...callerProps}
                href={githubBlobUrl(linkTarget.repoFullName, linkTarget.indexedSha, caller.file, caller.line)}
                target="_blank"
                rel="noopener noreferrer"
                className={`${callerProps.className} ${LINK_CLASS}`}
              >
                {text}
              </a>
            ) : (
              <div {...callerProps} role="group" tabIndex={0}>
                {text}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
