/* useFocusAfterRemoval — when an item leaves a list and takes the keyboard
   focus with it, moves the focus to the item that followed it, else the last
   item, else the fallback. Items are the list's direct children, marked with
   `data-item-id`. */
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = "button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";

export interface IRemovedListItem {
  id: string;
  /** Ids of the items after it when it was removed, nearest first. */
  followingIds: string[];
}

interface IFocusAfterRemovalOptions {
  listRef: RefObject<HTMLElement | null>;
  /** Ids of the items shown now. */
  itemIds: string[];
  /** The item that is leaving; a new object for every removal. */
  removedItem: IRemovedListItem | null;
  /** What gets the focus inside the next item. */
  focusSelector: string;
  /** Its first focusable element gets the focus when no item is left. */
  fallbackRef: RefObject<HTMLElement | null>;
  /** False while the list may be replaced as a whole; a removal is then dropped. */
  isEnabled: boolean;
}

function checkIsFocusLost(): boolean {
  const activeElement = document.activeElement;

  return activeElement === null || activeElement === document.body;
}

export function useFocusAfterRemoval({
  listRef,
  itemIds,
  removedItem,
  focusSelector,
  fallbackRef,
  isEnabled,
}: IFocusAfterRemovalOptions): void {
  const handledItemRef = useRef<IRemovedListItem | null>(null);

  // Syncs the DOM focus with the list once the removed item is no longer rendered.
  useEffect(() => {
    if (!removedItem || handledItemRef.current === removedItem) {
      return;
    }

    if (!isEnabled) {
      handledItemRef.current = removedItem;

      return;
    }

    if (itemIds.includes(removedItem.id)) {
      return;
    }

    handledItemRef.current = removedItem;

    if (!checkIsFocusLost()) {
      return;
    }

    const items = Array.from(listRef.current?.children ?? []).filter((child): child is HTMLElement => {
      return child instanceof HTMLElement;
    });
    const nextId = removedItem.followingIds.find((followingId) => {
      return itemIds.includes(followingId);
    });
    const nextItem =
      items.find((item) => {
        return item.dataset.itemId === nextId;
      }) ?? items.at(-1);
    const nextFocus =
      nextItem?.querySelector<HTMLElement>(focusSelector) ??
      fallbackRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);

    nextFocus?.focus();
  }, [removedItem, itemIds, isEnabled, listRef, fallbackRef, focusSelector]);
}
