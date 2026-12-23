/** The alert of an Instance whose storage is full. */
import type { Instance } from "@haku/sdk/management";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { isFull } from "../gigabytes";
import { storageQuotaQuery } from "../queries";

/** Says on every page of an Instance that its storage is full, and leads to its Settings. */
export function FullStorageAlert({
  instance: { id: instanceId, organizationId, primaryDomain },
}: {
  readonly instance: Instance;
}) {
  // When it cannot be read, Settings says so: here, nothing is known to be wrong.
  const { data: storageQuota, refetch } = useQuery(storageQuotaQuery(instanceId));
  const page = useLocation({ select: ({ pathname }) => pathname });
  const readOn = useRef(page);
  // It stays while the User moves between the pages, and mail arrives meanwhile.
  useEffect(() => {
    if (readOn.current !== page) {
      readOn.current = page;
      // Not awaited: the query says itself how it went. The new page may be reading it already.
      void refetch({ cancelRefetch: false });
    }
  }, [page, refetch]);
  return (
    storageQuota !== undefined &&
    isFull(storageQuota) && (
      <Alert variant="destructive">
        <AlertTitle className="wrap-anywhere">{primaryDomain.name} has no storage left</AlertTitle>
        <AlertDescription>
          Its mail accounts can neither receive nor send until some of their mail is deleted or{" "}
          {storageQuota.billingManaged
            ? "your billing plan gives it more storage"
            : "its limit is raised"}
          .{" "}
          <Link to="/$organizationId/$instanceId/settings" params={{ organizationId, instanceId }}>
            Open Settings
          </Link>
        </AlertDescription>
      </Alert>
    )
  );
}
