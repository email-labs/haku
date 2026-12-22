import { Text } from "@haku/ui/components/text";

/**
 * What to do when Haku does not answer. Whoever runs the server finds the reason in its log: the
 * console never shows the state of Haku's own services.
 */
export function WhatToTry() {
  return (
    <>
      Check your connection, then try again. If it keeps failing, whoever runs this server can find
      the reason with <Text variant="code">docker compose logs</Text>.
    </>
  );
}
