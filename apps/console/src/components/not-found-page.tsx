/** The one page for everything that is not found. */
import { buttonVariants } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { Link } from "@tanstack/react-router";

import { CenteredPage } from "./centered-page";

/** Stands in for an address without a page, and alike for one that the User may not see. */
export function NotFoundPage() {
  return (
    <CenteredPage title="Page not found">
      <Text>Nothing is at this address. Check it for a typing mistake, or start again.</Text>
      <Link to="/" className={buttonVariants({ className: "self-start" })}>
        Open the console
      </Link>
    </CenteredPage>
  );
}
