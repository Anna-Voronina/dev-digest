import React from "react";
import { Icon, type IconName } from "../icons";

interface ICardEmptyStateProps {
  title: string;
  description: React.ReactNode;
  icon?: IconName;
  /** Usually a small `Button`. */
  action?: React.ReactNode;
}

/** Empty content of a `Card` that keeps its own title. For a whole page or tab, use `EmptyState`. */
export function CardEmptyState({ title, description, icon, action }: ICardEmptyStateProps) {
  const IconComponent = icon ? Icon[icon] : null;

  return (
    <div className="flex flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
      {IconComponent && (
        <div className="mb-1.5 grid size-10 place-items-center rounded-lg border border-border bg-bg-surface text-text-muted">
          <IconComponent size={20} aria-hidden />
        </div>
      )}
      <div className="text-sm font-semibold text-text-primary">{title}</div>
      <div className="max-w-[360px] text-[13px] leading-normal text-text-secondary">{description}</div>
      {action && <div className="mt-2.5">{action}</div>}
    </div>
  );
}
