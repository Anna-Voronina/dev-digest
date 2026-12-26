import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@devdigest/ui";
import type { IntentMissingReason, IntentSource, IntentSourceKind } from "@devdigest/shared";
import { GROUP_LABEL_CLASSES } from "@/domains/intent/constants";

/** Sources named by their kind; the others carry their own label, such as "#471". */
const SOURCE_KIND_KEYS: Record<IntentSourceKind, string | null> = {
  title: "sourceKind.title",
  description: "sourceKind.description",
  files: "sourceKind.files",
  issue: null,
  document: null,
  ticket: null,
  link: null,
};

const MISSING_REASON_KEYS: Record<IntentMissingReason, string> = {
  empty: "reason.empty",
  unavailable: "reason.unavailable",
  not_connected: "reason.notConnected",
  other_repo: "reason.otherRepo",
  unsupported: "reason.unsupported",
  limit: "reason.limit",
};

interface ISourceListProps {
  title: string;
  icon: IconName;
  sources: IntentSource[];
}

export function SourceList({ title, icon, sources }: ISourceListProps) {
  const t = useTranslations("brief.intentCard");
  const HeadingIcon = Icon[icon];

  return (
    <div className="min-w-0">
      <h3 className={`${GROUP_LABEL_CLASSES} text-text-muted`}>
        <HeadingIcon size={14} aria-hidden />
        {title}
      </h3>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px] text-text-secondary">
        {sources.map((source, index) => {
          const kindKey = SOURCE_KIND_KEYS[source.kind];
          const name = kindKey ? t(kindKey) : source.label;

          return (
            <li key={`${index}-${source.label}`} className="flex gap-2">
              <span aria-hidden className="text-text-muted">
                ·
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {name}
                {source.status === "shortened" && <span className="text-text-muted"> {t("shortened")}</span>}
                {source.status === "missing" && (
                  <span className="text-text-muted"> — {t(MISSING_REASON_KEYS[source.reason ?? "unavailable"])}</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
