/** Decides whether the suites that need a running deployment, with live Compute, can run. */

/**
 * Returns what a suite passes to `skip`: `false` when every setting is there, or the reason to skip.
 *
 * Throws in CI, where a skipped suite would pass without having tested anything.
 */
export const skipWithoutLiveCompute = (
  settings: Readonly<Record<string, string | undefined>>,
  inCi: boolean,
): string | false => {
  const missing = Object.keys(settings).filter((name) => !settings[name]);
  if (missing.length === 0) return false;
  const reason = `live-Compute tests need ${missing.join(", ")}`;
  if (inCi) throw new Error(reason);
  return reason;
};
