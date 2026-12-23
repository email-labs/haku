/** The browser's console, for the failures that no page shows. */

/**
 * Logs a failure that is dropped on purpose, by the kind of error alone: a message can carry
 * personal data. `details` holds only what the event needs, such as IDs.
 */
export function logDropped(event: string, error: Error, details: Readonly<Record<string, string>>) {
  // oxlint-disable-next-line eslint/no-console -- this module owns the browser's console
  console.warn({ event, failure: error.name, ...details });
}
