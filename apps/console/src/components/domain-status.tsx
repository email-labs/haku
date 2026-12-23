/** How the console words the status of a Domain. */
import type { Domain } from "@haku/sdk/management";
import { StatusMark } from "@haku/ui/components/status-mark";

/** Whether a Domain's ownership is verified. */
export function DomainStatus({ status }: Pick<Domain, "status">) {
  return status === "admitted" ? (
    <StatusMark state="success">Verified</StatusMark>
  ) : (
    <StatusMark state="warning">Not verified yet</StatusMark>
  );
}
