/** Where a visitor goes after signing in. */

/**
 * Returns `value` as a path on this origin, or `undefined` when it leads anywhere else. Browsers
 * read `//host`, `/\host` and paths with a tab in them as another host, so it is parsed as they do.
 */
export function returnPath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/")) {
    return undefined;
  }
  const { origin } = window.location;
  const url = URL.parse(value, origin);
  // Removing dot segments can leave `//host` as the path, as in `/.//host`.
  if (url?.origin !== origin || url.pathname.startsWith("//")) {
    return undefined;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
