/* BlastSymbolRow — one changed symbol: a header that opens and closes it, then its
   callers, the endpoints and the cron jobs. */
import { useTranslations } from "next-intl";
import { Badge, Icon, MonoLink } from "@devdigest/ui";
import type { BlastSymbolImpact } from "@devdigest/shared";
import { BLAST_HEADER_CLASSES, BLAST_KIND_TEXT_CLASSES } from "@/domains/blast/constants";
import { githubBlobUrl } from "@/lib/github-urls";
import { ExpandableList } from "../ExpandableList";

/** A long path wraps inside the card; `Badge` keeps its text on one line by default. */
const WRAPPING_BADGE_STYLE = { whiteSpace: "normal", overflowWrap: "anywhere" } as const;

/** The endpoints or cron jobs shown before the rest is asked for. */
const COLLAPSED_TARGET_COUNT = 10;

interface IBlastSymbolRowProps {
  impact: BlastSymbolImpact;
  isOpen: boolean;
  onToggle: () => void;
  repoFullName: string | null;
  /** The commit the lines belong to; without it the callers aren't links. */
  indexedSha: string | null;
}

export function BlastSymbolRow({ impact, isOpen, onToggle, repoFullName, indexedSha }: IBlastSymbolRowProps) {
  const t = useTranslations("blast");
  const { symbol, file, callers, caller_count: callerCount } = impact;
  const { endpoints_affected: endpoints, crons_affected: crons } = impact;
  const hasHiddenCallers = callerCount > callers.length;
  const Chevron = isOpen ? Icon.ChevronDown : Icon.ChevronRight;

  return (
    <div className="rounded-md border border-border">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={onToggle}
        className={isOpen ? BLAST_HEADER_CLASSES.open : BLAST_HEADER_CLASSES.closed}
      >
        <Chevron aria-hidden="true" size={13} className="shrink-0 text-text-muted" />
        <Icon.Code aria-hidden="true" size={14} className={`shrink-0 ${BLAST_KIND_TEXT_CLASSES.symbols}`} />
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
          <span className="mono text-[13px] font-semibold text-text-primary">{symbol}</span>
          <span className="mono text-xs text-text-muted">{file}</span>
        </span>
        <span className="shrink-0 whitespace-nowrap text-xs text-text-muted">
          {hasHiddenCallers
            ? t("moreCallers.count", { shown: callers.length, total: callerCount })
            : t("stat.callers", { count: callerCount })}
        </span>
      </button>

      {isOpen && (
        <div className="flex flex-col gap-2 border-t border-border py-2 pl-8 pr-3">
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {callers.map((caller) => {
              const location = `${caller.file}:${caller.line}`;

              return (
                <li key={`${location}:${caller.name}`} className="flex items-baseline gap-2">
                  <span className="relative min-w-0 flex-1 pl-[21px] text-[13px] [overflow-wrap:anywhere]">
                    {/* As high as one line, so the arrow is centered on the first line of a wrapped path. */}
                    <span className="absolute left-0 top-0 flex h-[1lh] items-center">
                      <Icon.CornerDownRight aria-hidden="true" size={13} className={BLAST_KIND_TEXT_CLASSES.callers} />
                    </span>
                    {indexedSha && repoFullName ? (
                      <MonoLink href={githubBlobUrl(repoFullName, indexedSha, caller.file, caller.line)}>
                        {location}
                      </MonoLink>
                    ) : (
                      <span className="mono text-[13px] text-text-secondary">{location}</span>
                    )}
                  </span>
                  {caller.is_test && <Badge>{t("testMark")}</Badge>}
                  <span className="max-w-[35%] text-xs text-text-muted [overflow-wrap:anywhere]">{caller.name}</span>
                </li>
              );
            })}
          </ul>

          {hasHiddenCallers && <p className="m-0 text-xs text-text-muted">{t("moreCallers.note")}</p>}

          {endpoints.length > 0 && (
            <ExpandableList
              limit={COLLAPSED_TARGET_COUNT}
              label={t("stat.endpoints", { count: endpoints.length })}
              className="m-0 flex list-none flex-wrap gap-1.5 p-0"
            >
              {endpoints.map((endpoint) => {
                return (
                  <li key={endpoint} className="min-w-0">
                    <Badge
                      mono
                      icon="Globe"
                      color="var(--ok)"
                      bg="var(--ok-bg)"
                      style={WRAPPING_BADGE_STYLE}
                    >
                      {endpoint}
                    </Badge>
                  </li>
                );
              })}
            </ExpandableList>
          )}

          {crons.length > 0 && (
            <ExpandableList
              limit={COLLAPSED_TARGET_COUNT}
              label={t("stat.crons", { count: crons.length })}
              className="m-0 flex list-none flex-wrap gap-1.5 p-0"
            >
              {crons.map((cron) => {
                return (
                  <li key={cron} className="min-w-0">
                    <Badge mono icon="Clock" color="var(--warn)" bg="var(--warn-bg)" style={WRAPPING_BADGE_STYLE}>
                      {cron}
                    </Badge>
                  </li>
                );
              })}
            </ExpandableList>
          )}
        </div>
      )}
    </div>
  );
}
