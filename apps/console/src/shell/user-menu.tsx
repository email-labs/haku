/** The menu at the foot of the sidebar. */
import type { Organization } from "@haku/sdk/management";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@haku/ui/components/dropdown-menu";
import { FieldError } from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { Text } from "@haku/ui/components/text";
import { useRef } from "react";

import { useSession } from "../queries";
import { signOutFailure, useSignOut } from "./use-sign-out";

/** The foot of the sidebar: the open Organization, the signed-in User, and signing out. */
export function UserMenu({ organization }: { readonly organization: Organization }) {
  const { data: session } = useSession();
  const signOut = useSignOut();
  const foot = useRef<HTMLDivElement>(null);
  return (
    <div ref={foot}>
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-2 px-4 py-2 text-left outline-none hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid data-popup-open:bg-sidebar-accent">
          <span className="flex min-w-0 flex-1 flex-col">
            <Text size="sm" tone="foreground" render={<span />} className="truncate">
              <span className="sr-only">Organization: </span>
              {organization.name}
            </Text>
            <Text variant="caption" render={<span />} className="truncate">
              <span className="sr-only">Signed in as </span>
              {session?.user.email}
            </Text>
          </span>
          <Text tone="muted" render={<span />} className="inline-flex">
            <Glyph name="chevrons-vertical" />
          </Text>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="center" container={foot} className="w-anchor-inset">
          <DropdownMenuItem disabled={signOut.isPending} onClick={() => signOut.mutate()}>
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {signOut.isError && <FieldError className="px-4 pb-2">{signOutFailure}</FieldError>}
    </div>
  );
}
