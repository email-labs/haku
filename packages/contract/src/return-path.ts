/** The one rule for where a visitor may go after signing in, which the console and the API share. */

/** Stands in for the console's origin. A path leads to the same place on any origin. */
const origin = "http://haku.invalid";

/**
 * Returns `value` as a path on the console's own origin, written as a browser does, or `undefined`
 * when it leads anywhere else. Browsers read `//host`, `/\host` and paths with a tab in them as
 * another host, so it is parsed as they do.
 */
export function returnPath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/")) {
    return undefined;
  }
  const url = URL.parse(value, origin);
  // Removing dot segments can leave `//host` as the path, as in `/.//host`.
  if (url?.origin !== origin || url.pathname.startsWith("//")) {
    return undefined;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
