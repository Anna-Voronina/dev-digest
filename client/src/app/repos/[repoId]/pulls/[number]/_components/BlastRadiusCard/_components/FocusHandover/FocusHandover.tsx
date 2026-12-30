/* FocusHandover — for a button that moves to another place as a new element. When the
   focused one goes away, the one that appears with it gets the focus. */
"use client";

import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

interface IFocusHandoverProps {
  /** Shared by both places; true while a focused button is going away. */
  handoverRef: RefObject<boolean>;
  children: ReactNode;
}

export function FocusHandover({ handoverRef, children }: IFocusHandoverProps) {
  const wrapperRef = useRef<HTMLSpanElement>(null);

  // A layout effect's cleanup runs while the leaving button is still in the document.
  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;

    if (handoverRef.current && document.activeElement === document.body) {
      wrapper?.querySelector("button")?.focus();
    }

    return () => {
      if (wrapper?.contains(document.activeElement)) {
        handoverRef.current = true;
        // Only a button that appears in this same update may take it.
        queueMicrotask(() => {
          handoverRef.current = false;
        });
      }
    };
  }, [handoverRef]);

  return (
    <span ref={wrapperRef} className="contents">
      {children}
    </span>
  );
}
