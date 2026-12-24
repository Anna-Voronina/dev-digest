/* InjectionBadge — the injection check's result next to a skill's name:
   "Injection detected" (red), "Not checked" (yellow) or "No injection found"
   (green). Lists leave the green one out, so skills that need attention stand out. */
"use client";

import { useTranslations } from "next-intl";
import { Badge, type IconName } from "@devdigest/ui";
import type { InjectionStatus } from "@devdigest/shared";

interface IBadgeLook {
  color: string;
  background: string;
  icon: IconName;
}

const BADGE_LOOKS: Record<InjectionStatus, IBadgeLook> = {
  flagged: { color: "var(--crit)", background: "var(--crit-bg)", icon: "AlertTriangle" },
  unchecked: { color: "var(--warn)", background: "var(--warn-bg)", icon: "Shield" },
  clean: { color: "var(--ok)", background: "var(--ok-bg)", icon: "Check" },
};

interface IInjectionBadgeProps {
  status: InjectionStatus;
  /** Also show a badge for a skill that passed the check. */
  shouldShowClean?: boolean;
}

export function InjectionBadge({ status, shouldShowClean = false }: IInjectionBadgeProps) {
  const t = useTranslations("skills");

  if (status === "clean" && !shouldShowClean) {
    return null;
  }

  const look = BADGE_LOOKS[status];

  return (
    <span title={t(`injection.badgeTitle.${status}`)} className="inline-flex shrink-0">
      <Badge color={look.color} bg={look.background} icon={look.icon}>
        {t(`injection.badge.${status}`)}
      </Badge>
    </span>
  );
}
