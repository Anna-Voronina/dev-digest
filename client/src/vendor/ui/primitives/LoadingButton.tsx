/* LoadingButton — a small refresh button that stays focusable while its action runs.
   The kit's `loading` disables the button, and a disabled button can lose the focus,
   so this gives the same look with `aria-disabled`. */
import type { ReactNode } from "react";
import { Button } from "./Button";
import type { ButtonProps } from "./tokens";

/** As the kit styles a loading button. Inline, because the global `button` cursor wins over a class. */
const LOADING_STYLE = { opacity: 0.6, cursor: "not-allowed" } as const;

interface ILoadingButtonProps {
  kind: ButtonProps["kind"];
  isLoading: boolean;
  onClick: () => void;
  /** The name of a button that has only the icon. */
  label?: string;
  tooltip?: string;
  children?: ReactNode;
}

export function LoadingButton({ kind, isLoading, onClick, label, tooltip, children }: ILoadingButtonProps) {
  const handleClick = () => {
    if (!isLoading) {
      onClick();
    }
  };

  return (
    <Button
      kind={kind}
      size="sm"
      icon="RefreshCw"
      aria-label={label}
      title={tooltip}
      aria-disabled={isLoading}
      aria-busy={isLoading}
      className={isLoading ? "[&_svg]:animate-spin" : undefined}
      style={isLoading ? LOADING_STYLE : undefined}
      onClick={handleClick}
    >
      {children}
    </Button>
  );
}
