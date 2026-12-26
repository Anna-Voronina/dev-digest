import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { DIFF_ORDERS, type DiffOrderType } from "@/domains/reviews/constants";

const ORDER_LABEL_KEYS: Record<DiffOrderType, string> = {
  smart: "smartDiff.smartOrder",
  original: "smartDiff.originalOrder",
};

interface IDiffOrderSwitchProps {
  order: DiffOrderType;
  onChange: (nextOrder: DiffOrderType) => void;
}

export function DiffOrderSwitch({ order, onChange }: IDiffOrderSwitchProps) {
  const t = useTranslations("prReview");

  return (
    <div role="group" aria-label={t("smartDiff.orderLabel")} className="flex gap-1">
      {DIFF_ORDERS.map((option) => {
        return (
          <Button
            key={option}
            type="button"
            kind="tertiary"
            size="sm"
            active={option === order}
            aria-pressed={option === order}
            onClick={() => onChange(option)}
          >
            {t(ORDER_LABEL_KEYS[option])}
          </Button>
        );
      })}
    </div>
  );
}
