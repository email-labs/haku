/** Adding a domain, which every page beside the sidebar can start. */
import type { OrganizationId } from "@haku/id";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, createContext, useContext, useState } from "react";

import { DomainDialog } from "../components/domain-dialog";
import { useAddDomain } from "../queries";

type AddDomain = {
  /** Whether the dialog is open, as it is until the new Domain's page is. */
  readonly isOpen: boolean;
  readonly open: () => void;
};

const AddDomainContext = createContext<AddDomain | undefined>(undefined);

/** The dialog that adds a domain, inside an `AddDomainProvider`. */
export function useAddDomainDialog() {
  const dialog = useContext(AddDomainContext);
  if (dialog === undefined) {
    throw new Error("Adding a domain needs an AddDomainProvider around it");
  }
  return dialog;
}

/**
 * Holds the dialog that adds a domain to an Organization, for everything in `children`. It leads to
 * the new Domain's page. `first` tells that the Organization has no domain yet.
 */
export function AddDomainProvider({
  organizationId,
  first,
  children,
}: {
  readonly organizationId: OrganizationId;
  readonly first: boolean;
  readonly children: ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const navigate = useNavigate();
  const mutation = useAddDomain(organizationId);
  return (
    <AddDomainContext value={{ isOpen, open: () => setOpen(true) }}>
      {children}
      <DomainDialog
        open={isOpen}
        onOpenChange={setOpen}
        title="Add a domain"
        description={
          first
            ? "What comes after the @ in your mail addresses. Its DNS records are next."
            : "It becomes a separate environment, with storage and mail accounts of its own. To share those of a domain you already have, use Link domain on the Domains page."
        }
        mutation={mutation}
        showAdded={({ id, primaryDomain }) =>
          navigate({
            to: "/$organizationId/$instanceId/domains/$domainId",
            params: { organizationId, instanceId: id, domainId: primaryDomain.id },
          })
        }
      />
    </AddDomainContext>
  );
}
