/** What lies over the page now, wherever it was opened from. */

const overlays = ["dialog", "alertdialog", "menu"]
  .map((role) => `[role=${role}][data-open]:not([data-slot=sidebar], :has([data-slot=command]))`)
  .join();

/**
 * Whether a dialog or a menu is open. Another must not be stacked on it, least of all on a
 * password that is shown once. The sidebar of a phone and the command palette do not count: they
 * make way.
 */
export const isPageCovered = () => document.querySelector(overlays) !== null;
