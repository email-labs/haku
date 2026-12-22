import { useEffect, useRef } from "react";

/** Elements that already do something of their own when Enter is pressed in them. */
const answersEnter = "input,button,a,[role=switch]";

/**
 * Runs `onEnter` and `onEscape` for their keys, wherever the focus is. Enter is left to the
 * controls that use it themselves, such as a field, which submits its form.
 */
export function useShortcuts(shortcuts: {
  readonly onEnter: () => void;
  readonly onEscape: () => void;
}) {
  const latest = useRef(shortcuts);
  useEffect(() => {
    latest.current = shortcuts;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) {
        return;
      }
      if (event.key === "Escape") {
        latest.current.onEscape();
      } else if (
        event.key === "Enter" &&
        !(event.target instanceof Element && event.target.closest(answersEnter))
      ) {
        event.preventDefault();
        latest.current.onEnter();
      }
    };
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  }, []);
}
