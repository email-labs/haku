/** The menu at the foot of the sidebar. */
import type { Organization } from "@haku/sdk/management";
import { Button } from "@haku/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@haku/ui/components/combobox";
import { FieldError } from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { useSidebar } from "@haku/ui/components/sidebar";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { QueryState } from "../components/query-state";
import { organizationsQuery, useSession } from "../queries";
import { useCreateOrganizationDialog } from "./create-organization";
import { signOutFailure, useSignOut } from "./use-sign-out";

/**
 * The foot of the sidebar: the open Organization and the signed-in User. It lists the
 * Organizations that the User owns, and ends with creating another and signing out.
 */
export function UserMenu({ organization }: { readonly organization: Organization }) {
  const { data: session } = useSession();
  const organizations = useQuery(organizationsQuery);
  const signOut = useSignOut();
  const createOrganization = useCreateOrganizationDialog();
  const foot = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const { setOpenMobile } = useSidebar();
  const [listed, setListed] = useState(false);

  const open = (chosen: Organization | null) => {
    if (chosen === null) {
      return;
    }
    setOpenMobile(false);
    // Not awaited: the router itself shows a page that fails to open.
    void navigate({ to: "/$organizationId", params: { organizationId: chosen.id } });
  };

  return (
    <div>
      <Combobox
        open={listed}
        onOpenChange={setListed}
        items={organizations.data ?? [organization]}
        value={organization}
        onValueChange={open}
        itemToStringLabel={({ name }) => name}
        isItemEqualToValue={(one, other) => one.id === other.id}
      >
        <ComboboxTrigger
          ref={foot}
          aria-label={`Organization: ${organization.name}, signed in as ${session?.user.email}`}
          className="flex h-auto w-full min-w-0 justify-start gap-2 px-4 py-2 text-left hover:bg-sidebar-accent focus-visible:-outline-offset-2 data-popup-open:bg-sidebar-accent"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <Text size="sm" tone="foreground" render={<span />} className="truncate">
              {organization.name}
            </Text>
            <Text variant="caption" render={<span />} className="truncate">
              {session?.user.email}
            </Text>
          </span>
          <Glyph name="chevrons-vertical" />
        </ComboboxTrigger>
        <ComboboxContent
          anchor={foot}
          side="top"
          align="center"
          aria-label="Organizations"
          className="flex w-anchor-inset flex-col"
        >
          <ComboboxInput
            aria-label="Find an organization"
            placeholder="Find an organization"
            showTrigger={false}
            className="shrink-0 border-0 border-b"
          />
          <ComboboxEmpty>No organization matches.</ComboboxEmpty>
          <ComboboxList className="min-h-0">
            {(owned: Organization) => (
              <ComboboxItem key={owned.id} value={owned}>
                <span className="min-w-0 flex-1 wrap-anywhere">{owned.name}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
          {organizations.data === undefined && (
            <div className="flex flex-col gap-2 border-t p-3">
              <QueryState query={organizations} />
            </div>
          )}
          <div className="flex shrink-0 flex-col gap-1 border-t p-1">
            <Button
              variant="outline"
              className="h-8 w-full"
              onClick={() => {
                setListed(false);
                setOpenMobile(false);
                createOrganization.open();
              }}
            >
              Create organization
            </Button>
            <Button
              variant="outline"
              className="h-8 w-full"
              disabled={signOut.isPending}
              onClick={() => {
                setListed(false);
                signOut.mutate();
              }}
            >
              Sign out
            </Button>
          </div>
        </ComboboxContent>
      </Combobox>
      {signOut.isError && <FieldError className="px-4 pb-2">{signOutFailure}</FieldError>}
    </div>
  );
}
