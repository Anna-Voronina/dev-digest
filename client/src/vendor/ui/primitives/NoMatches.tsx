/* NoMatches — stands in the place of a list when its filter or search matches nothing. */
import type { CSSProperties } from "react";
import { Button } from "./Button";
import { CardEmptyState } from "./CardEmptyState";

interface INoMatchesProps {
  isShown: boolean;
  /** For a screen reader. Without the typed text, so it is said once and not on every letter. */
  announcement: string;
  title: string;
  description: string;
  clearLabel: string;
  onClear: () => void;
  /** The place of the list, applied only when shown. */
  className?: string;
  style?: CSSProperties;
}

export function NoMatches({
  isShown,
  announcement,
  title,
  description,
  clearLabel,
  onClear,
  className = "",
  style,
}: INoMatchesProps) {
  return (
    <div className={`relative ${isShown ? `flex flex-col ${className}` : ""}`} style={isShown ? style : undefined}>
      {/* Always there, so a screen reader announces the text that appears in it. */}
      <div role="status" className="sr-only">
        {isShown ? announcement : ""}
      </div>
      {isShown && (
        // The title holds what the user typed, which can be one long word.
        <div className="my-auto [overflow-wrap:anywhere]">
          <CardEmptyState
            icon="Search"
            title={title}
            description={description}
            action={
              <Button kind="secondary" size="sm" onClick={onClear}>
                {clearLabel}
              </Button>
            }
          />
        </div>
      )}
    </div>
  );
}
