/** Shows a generated Mail Account password, the only time that anyone can see it. */
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haku/ui/components/dialog";
import { Text } from "@haku/ui/components/text";
import { useBlocker } from "@tanstack/react-router";
import type { RefObject } from "react";

/**
 * A generated password with what a mail app needs beside it. Keep it only in the state of the
 * component that opens the dialog. A mutation must not return it, because the mutation cache keeps
 * what a mutation returns.
 */
export type NewPassword = {
  readonly address: string;
  readonly password: string;
  /** The server's name, which the Domain's MX record has. */
  readonly hostname: string | undefined;
};

/** The standard ports, which Haku listens on. */
const connections = [
  ["IMAP", "993", "TLS"],
  ["SMTP", "465", "TLS"],
  ["SMTP", "587", "STARTTLS"],
] as const;

/**
 * Shows a password until `onDone`. Nothing else closes the dialog: the password could not be shown
 * again. `finalFocus` is what has the focus afterwards.
 */
export function PasswordDialog({
  title,
  created: { address, password, hostname },
  finalFocus,
  onDone,
}: {
  readonly title: string;
  readonly created: NewPassword;
  readonly finalFocus: RefObject<HTMLElement | null>;
  readonly onDone: () => void;
}) {
  // Back would leave the page with the password. Before a reload, the browser asks.
  useBlocker({ shouldBlockFn: () => true });
  return (
    <Dialog open disablePointerDismissal>
      <DialogContent showCloseButton={false} finalFocus={finalFocus} className="sm:max-w-md">
        <DialogHeader className="pr-0">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Copy the password now. It is not shown again after you close this.
          </DialogDescription>
        </DialogHeader>
        <CopyField label="Address" value={address} />
        <CopyField label="Password" secret value={password} />
        {hostname !== undefined && (
          <>
            <CopyField label="Server" value={hostname} />
            <div className="flex flex-col gap-2">
              <Text variant="label">Ports</Text>
              <ul className="flex flex-col border">
                {connections.map(([protocol, port, security]) => (
                  <li key={port} className="flex gap-4 border-b px-3 py-2 last:border-b-0">
                    <Text size="xs" tone="foreground" render={<span />} className="w-12">
                      {protocol}
                    </Text>
                    <Text size="xs" tone="foreground" numeric render={<span />} className="w-12">
                      {port}
                    </Text>
                    <Text size="xs" tone="muted" render={<span />}>
                      {security}
                    </Text>
                  </li>
                ))}
              </ul>
            </div>
            <Text variant="caption">
              A mail app reads mail over IMAP and sends it over SMTP, on either port. The user name
              is the whole address.
            </Text>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onDone}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
