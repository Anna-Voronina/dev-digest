import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import { GROUP_LABEL_CLASSES } from "@/domains/intent/constants";

export function ScopeList({ title, items, isInScope }: { title: string; items: string[]; isInScope: boolean }) {
  const t = useTranslations("brief.intentCard");
  const HeadingIcon = isInScope ? Icon.CircleCheck : Icon.CircleMinus;

  return (
    <div className="min-w-0">
      <h3 className={`${GROUP_LABEL_CLASSES} ${isInScope ? "text-ok" : "text-text-muted"}`}>
        <HeadingIcon size={14} aria-hidden />
        {title}
      </h3>
      {items.length === 0 ? (
        <p className="m-0 flex gap-2 text-[13px] text-text-muted">
          <span aria-hidden>·</span>
          <span>{t("nothingListed")}</span>
        </p>
      ) : (
        <ul
          className={`m-0 flex list-none flex-col gap-1.5 p-0 text-[13px] ${isInScope ? "text-text-secondary" : "text-text-muted"}`}
        >
          {items.map((item, index) => {
            return (
              <li key={`${index}-${item}`} className="flex gap-2">
                <span aria-hidden className="text-text-muted">
                  ·
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{item}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
