/** The one place in the console that reaches for the browser's timers. */

/** Calls `action` once, after this many milliseconds. Returns what cancels it, for an effect. */
export function after(milliseconds: number, action: () => void) {
  const timer = setTimeout(action, milliseconds);
  return () => clearTimeout(timer);
}
