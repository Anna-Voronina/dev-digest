/* useElementHeight — follows the rendered height of one element. Put the
   returned `ref` on the element; `height` is 0 until it has been measured. */
import { useCallback, useState, type RefCallback } from "react";

export function useElementHeight(): { ref: RefCallback<HTMLElement>; height: number } {
  const [height, setHeight] = useState(0);

  // Stable, so React doesn't restart the observer on every render.
  const ref = useCallback((element: HTMLElement | null) => {
    if (!element) {
      return undefined;
    }

    // It also reports once right after `observe`, which gives the first height.
    const observer = new ResizeObserver(() => {
      // Padding and border included. Rounded down, so what sits under the element leaves no gap.
      setHeight(Math.floor(element.getBoundingClientRect().height));
    });
    observer.observe(element, { box: "border-box" });

    return () => {
      observer.disconnect();
    };
  }, []);

  return { ref, height };
}
