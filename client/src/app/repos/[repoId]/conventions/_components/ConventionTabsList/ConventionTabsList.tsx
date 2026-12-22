/* ConventionTabsList — the Pending / Accepted / Rejected tabs and the cards of
   the current one. A saved decision moves a card to another tab: screen
   readers hear where it went, and the keyboard focus goes to the next card if
   it was lost with the moved one. */
"use client";

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Tabs } from "@devdigest/ui";
import type { ConventionCandidate, ConventionStatus } from "@devdigest/shared";
import {
  CONVENTION_EMPTY_TAB_KEYS,
  CONVENTION_TAB_LABEL_KEYS,
  CONVENTION_TABS,
} from "@/domains/conventions/constants";
import { countConventionsByStatus, filterConventionsByStatus } from "@/domains/conventions/utils";
import { useFocusAfterRemoval, type IRemovedListItem } from "@/lib/hooks/useFocusAfterRemoval";
import { ConventionCard } from "../ConventionCard";

/** Recent announcements kept in the live region, so quick moves are all read out. */
const ANNOUNCEMENTS_KEPT = 3;

interface IConventionTabsListProps {
  repoId: string;
  /** Every convention of the repo; the list shows the current tab's. */
  conventions: ConventionCandidate[];
  tab: ConventionStatus;
  onTabChange: (tab: string) => void;
  /** `owner/repo`, for the cards' GitHub links. */
  repoFullName?: string;
  /** True during a scan, which may replace the conventions. */
  isLocked: boolean;
}

/** A card whose decision was saved, with the tab it was decided in. */
interface IRemovedCard extends IRemovedListItem {
  tab: ConventionStatus;
}

interface IAnnouncement {
  key: number;
  text: string;
}

export function ConventionTabsList({
  repoId,
  conventions,
  tab,
  onTabChange,
  repoFullName,
  isLocked,
}: IConventionTabsListProps) {
  const t = useTranslations("conventions");
  const listRef = useRef<HTMLUListElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const announcementCountRef = useRef(0);
  const [announcements, setAnnouncements] = useState<IAnnouncement[]>([]);
  const [removedCard, setRemovedCard] = useState<IRemovedCard | null>(null);

  const tabConventions = filterConventionsByStatus(conventions, tab);
  const tabCounts = countConventionsByStatus(conventions);
  const tabs = CONVENTION_TABS.map((status) => {
    return { key: status, label: t(CONVENTION_TAB_LABEL_KEYS[status]), count: tabCounts[status] };
  });

  useFocusAfterRemoval({
    listRef,
    itemIds: tabConventions.map((convention) => {
      return convention.id;
    }),
    // A save that finishes after a tab switch still sets its card, from the click's
    // render; it only counts while its own tab is shown.
    removedItem: removedCard?.tab === tab ? removedCard : null,
    focusSelector: "button[aria-pressed]",
    fallbackRef: tabsRef,
    isEnabled: !isLocked,
  });

  const handleTabChange = (nextTab: string) => {
    setRemovedCard(null);
    onTabChange(nextTab);
  };

  return (
    <>
      {/* Not atomic: only a new message is read, not the ones still kept. */}
      <div role="status" aria-atomic="false" className="sr-only">
        {announcements.map((announcement) => {
          return <p key={announcement.key}>{announcement.text}</p>;
        })}
      </div>
      <div ref={tabsRef} className="mb-4">
        <Tabs tabs={tabs} value={tab} onChange={handleTabChange} pad="0" />
      </div>
      {tabConventions.length === 0 && (
        <p className="py-10 text-center text-sm text-text-secondary">{t(CONVENTION_EMPTY_TAB_KEYS[tab])}</p>
      )}
      {/* The label names the current tab: the kit's tabs don't mark the active one for screen readers. */}
      <ul
        ref={listRef}
        aria-label={t("tabs.listLabel", { tab: t(CONVENTION_TAB_LABEL_KEYS[tab]) })}
        className="flex list-none flex-col gap-3 p-0"
      >
        {tabConventions.map((convention, cardIndex) => {
          const handleDecisionSaved = (status: ConventionStatus) => {
            announcementCountRef.current += 1;

            const announcement = {
              key: announcementCountRef.current,
              text: t("tabs.moved", { rule: convention.rule, tab: t(CONVENTION_TAB_LABEL_KEYS[status]) }),
            };

            setAnnouncements((current) => {
              return [...current, announcement].slice(-ANNOUNCEMENTS_KEPT);
            });
            setRemovedCard({
              id: convention.id,
              tab,
              followingIds: tabConventions.slice(cardIndex + 1).map((followingConvention) => {
                return followingConvention.id;
              }),
            });
          };

          return (
            <li key={convention.id} data-item-id={convention.id}>
              <ConventionCard
                repoId={repoId}
                convention={convention}
                repoFullName={repoFullName}
                onDecisionSaved={handleDecisionSaved}
                isLocked={isLocked}
              />
            </li>
          );
        })}
      </ul>
    </>
  );
}
