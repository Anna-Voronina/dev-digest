/* InjectionPanel — why a skill can't be enabled: the reasons and quotes of a
   flagged skill, or a note that the check hasn't run. Shown in the import
   preview and above the skill editor's tabs, in the look of a finding card.
   A long list of reasons scrolls, so the title and the button stay in view.
   Renders nothing for a clean skill. */
"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@devdigest/ui";
import type { InjectionCheck } from "@devdigest/shared";

interface IInjectionPanelProps {
  check: InjectionCheck;
  /** What to do next, which depends on whether the skill is saved yet. */
  hint: string;
  /** A button on the right, e.g. to run the check. */
  action?: ReactNode;
}

export function InjectionPanel({ check, hint, action }: IInjectionPanelProps) {
  const t = useTranslations("skills");

  if (check.status === "clean") {
    return null;
  }

  return (
    <Alert
      variant={check.status === "flagged" ? "error" : "warning"}
      title={t(`injection.title.${check.status}`)}
      action={action}
      details={
        check.findings.length > 0 && (
          <ul className="m-0 flex max-h-50 list-none flex-col gap-3 overflow-y-auto px-4 py-3">
            {check.findings.map((finding, index) => {
              return (
                <li key={`${index}-${finding.reason}`}>
                  <p>{finding.reason}</p>
                  {finding.quote && (
                    <blockquote className="mono m-0 mt-1.5 break-words rounded-md border border-border bg-bg-primary px-3 py-2 text-xs text-text-secondary">
                      {finding.quote}
                    </blockquote>
                  )}
                </li>
              );
            })}
          </ul>
        )
      }
    >
      <p>{hint}</p>
    </Alert>
  );
}
