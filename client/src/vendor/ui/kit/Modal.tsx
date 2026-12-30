import React from "react";
import { IconBtn } from "../primitives";

/** What Tab can reach. Elements with a negative tabindex are filtered out later. */
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]';

/** Keeps Tab and Shift+Tab inside the dialog by wrapping around at both ends. */
function keepFocusInside(dialog: HTMLElement, event: KeyboardEvent) {
  const focusableElements = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    return element.tabIndex >= 0;
  });
  const firstElement = focusableElements[0];
  const lastElement = focusableElements[focusableElements.length - 1];

  if (!firstElement || !lastElement) {
    event.preventDefault();
    dialog.focus();

    return;
  }

  const activeElement = document.activeElement;
  const edgeElement = event.shiftKey ? firstElement : lastElement;
  const isLeaving =
    activeElement === edgeElement ||
    activeElement === document.body ||
    (event.shiftKey && activeElement === dialog);

  if (isLeaving) {
    event.preventDefault();
    (event.shiftKey ? lastElement : firstElement).focus();
  }
}

export function Modal({
  width = 720,
  title,
  subtitle,
  onClose,
  children,
  footer,
  size = "default",
  closeOnEscape = false,
}: {
  width?: number;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose?: () => void;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  /** "full" ignores `width`, fills the window and blurs the page behind. */
  size?: "default" | "full";
  /** Has an effect only together with `onClose`. */
  closeOnEscape?: boolean;
}) {
  const isFull = size === "full";
  const titleId = React.useId();
  const dialogRef = React.useRef<HTMLDivElement>(null);
  // Read during the first render: an `autoFocus` child takes the focus before any effect runs.
  const [openerElement] = React.useState(() => {
    return typeof document === "undefined" ? null : document.activeElement;
  });

  // StrictMode runs the effect twice in development: this gives an `autoFocus` child the focus back.
  const focusedInsideRef = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    const dialog = dialogRef.current;

    if (dialog && !dialog.contains(document.activeElement)) {
      (focusedInsideRef.current ?? dialog).focus();
    }

    return () => {
      const activeElement = document.activeElement;
      focusedInsideRef.current =
        activeElement instanceof HTMLElement && dialog?.contains(activeElement) ? activeElement : null;

      if (openerElement instanceof HTMLElement && openerElement.isConnected) {
        openerElement.focus();
      }
    };
  }, [openerElement]);

  // On the document, not the dialog: a focused element that disappears leaves the focus on `body`.
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      const target = event.target as Node;

      // Menus in a portal (`SearchableSelect`) are outside the dialog and handle their own keys.
      if (!dialog || event.defaultPrevented || (target !== document.body && !dialog.contains(target))) {
        return;
      }

      if (event.key === "Tab") {
        keepFocusInside(dialog, event);
      } else if (event.key === "Escape" && closeOnEscape && onClose) {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeOnEscape, onClose]);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        display: "grid",
        // Without a column that can shrink, `maxWidth` below never applies in a narrow window.
        gridTemplateColumns: "minmax(0, 1fr)",
        placeItems: "center",
        zIndex: 50,
        padding: 28,
        ...(isFull && { placeItems: "stretch", gridTemplate: "minmax(0, 1fr) / minmax(0, 1fr)" }),
      }}
    >
      <div
        onClick={onClose}
        style={{
          position: "absolute",
          inset: 0,
          background: "rgba(0,0,0,0.5)",
          animation: "ddfadein .15s ease",
          ...(isFull && { backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)" }),
        }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className="outline-none"
        style={{
          position: "relative",
          width,
          maxWidth: "100%",
          maxHeight: "92%",
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-strong)",
          borderRadius: 14,
          boxShadow: "var(--shadow-modal)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          animation: "ddpop .18s ease",
          // The stretched grid cell sets the size, so the content's height is definite.
          ...(isFull && { width: "auto", maxHeight: "100%", minWidth: 0, minHeight: 0 }),
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 14,
            padding: "18px 24px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div style={{ flex: 1 }}>
            <div id={titleId} style={{ fontSize: 16, fontWeight: 700 }}>
              {title}
            </div>
            {subtitle && (
              <div style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 2 }}>{subtitle}</div>
            )}
          </div>
          {onClose && <IconBtn icon="X" label="Close" onClick={onClose} />}
        </div>
        <div
          style={{
            flex: 1,
            overflow: "auto",
            ...(isFull && { minHeight: 0, display: "flex", flexDirection: "column" }),
          }}
        >
          {children}
        </div>
        {footer && (
          <div style={{ borderTop: "1px solid var(--border)", padding: "16px 24px", background: "var(--bg-surface)" }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
