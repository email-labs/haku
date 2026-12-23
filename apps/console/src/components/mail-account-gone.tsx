/** What a dialog says once the Mail Account that it is about turns out not to exist. */
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";

/** Says that a Mail Account is gone. Nothing can be changed about it any more. */
export function MailAccountGone() {
  return (
    <Alert variant="destructive">
      <AlertTitle>This mail account no longer exists</AlertTitle>
      <AlertDescription>It was deleted, or its deletion has not finished.</AlertDescription>
    </Alert>
  );
}
