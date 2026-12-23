/** What surrounds every page of an Organization: the sidebar, or on a phone the bar that opens it. */
import type { Instance, Organization } from "@haku/sdk/management";
import { Button } from "@haku/ui/components/button";
import { Glyph } from "@haku/ui/components/glyph";
import { Logo } from "@haku/ui/components/logo";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from "@haku/ui/components/sidebar";
import { Text } from "@haku/ui/components/text";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useRef, useState } from "react";

import { CommandPalette, SearchButton } from "./command-palette";
import { DomainSelector } from "./domain-selector";
import { PageActionsProvider } from "./page-actions";
import { pages, useOpenPage } from "./pages";
import { UserMenu } from "./user-menu";

/**
 * Shows a page beside the sidebar. `chosen` is the Instance in the address, which is missing only
 * while the Organization has none: every page needs one, so then the sidebar lists no pages.
 */
export function ConsoleShell({
  organization,
  instances,
  chosen,
  children,
}: {
  readonly organization: Organization;
  readonly instances: readonly Instance[];
  readonly chosen: Instance | undefined;
  readonly children: ReactNode;
}) {
  const [searching, setSearching] = useState(false);
  const main = useRef<HTMLElement>(null);
  return (
    <SidebarProvider>
      <PageActionsProvider>
        <Sidebar>
          <nav aria-label="Console" className="flex min-h-0 flex-1 flex-col">
            <SidebarHeader className="gap-0 p-0">
              <div className="flex h-12 items-center gap-2 px-4">
                <Logo className="size-4" />
                <Text variant="title" size="xs" render={<span />}>
                  HAKU.
                </Text>
                <SearchButton onOpen={() => setSearching(true)} />
              </div>
              {chosen && (
                <DomainSelector
                  instances={instances}
                  chosen={chosen}
                  className="border-y border-sidebar-border"
                />
              )}
            </SidebarHeader>
            <SidebarContent className="py-3">
              {chosen && <PageLinks chosen={chosen} />}
            </SidebarContent>
            <SidebarFooter className="gap-0 border-t border-sidebar-border p-0">
              <UserMenu organization={organization} />
            </SidebarFooter>
          </nav>
        </Sidebar>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex h-12 items-stretch border-b bg-background md:hidden">
            <MenuButton />
            {/* In reach without opening the menu. */}
            {chosen && (
              <DomainSelector
                instances={instances}
                chosen={chosen}
                className="h-full w-auto flex-1"
              />
            )}
          </header>
          {/* Not a stop of its own: the palette moves the focus here with the page it opens. */}
          <SidebarInset
            ref={main}
            tabIndex={-1}
            className="outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
          >
            <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-6 md:px-10 md:py-8">
              {children}
            </div>
          </SidebarInset>
        </div>
        <CommandPalette
          open={searching}
          onOpenChange={setSearching}
          instances={instances}
          chosen={chosen}
          main={main}
        />
      </PageActionsProvider>
    </SidebarProvider>
  );
}

function MenuButton() {
  const { setOpenMobile } = useSidebar();
  return (
    <Button
      variant="outline"
      aria-label="Open menu"
      className="h-full w-16 border-r-border px-2"
      onClick={() => setOpenMobile(true)}
    >
      <Glyph name="menu" />
    </Button>
  );
}

function PageLinks({ chosen }: { readonly chosen: Instance }) {
  const openPage = useOpenPage();
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenu>
      {pages.map((page) => (
        <SidebarMenuItem key={page.to}>
          <SidebarMenuButton
            isActive={page === openPage}
            className="h-9 pl-6"
            render={
              <Link
                to={page.to}
                params={{ organizationId: chosen.organizationId, instanceId: chosen.id }}
                onClick={() => setOpenMobile(false)}
              />
            }
          >
            <span className="inline-flex opacity-60 svg-icon-sm">
              <Glyph name={page.icon} />
            </span>
            <span>{page.title}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );
}
