// A prototype: the ASCII icons from the landing page's character field, in the console sidebar.
import { useState } from "react";
import { Text } from "@haku/ui/components/text";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderRow,
  PageHeaderTitle,
} from "@haku/ui/components/page-header";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@haku/ui/components/sidebar";

import { AsciiIcon } from "./ascii-icons/ascii-icon";
import { ICON_COVERAGE, type AsciiIconName } from "./ascii-icons/coverage";

type Entry = { key: string; label: string; icon: AsciiIconName; count?: number; blurb: string };

const groups: { label: string; items: Entry[] }[] = [
  {
    label: "Instance",
    items: [
      { key: "overview", label: "Overview", icon: "home", blurb: "How the instance is doing." },
      {
        key: "domains",
        label: "Domains",
        icon: "globe",
        count: 4,
        blurb: "The domains it sends and receives for.",
      },
      {
        key: "accounts",
        label: "Mail accounts",
        icon: "user",
        count: 12,
        blurb: "The mailboxes inside it.",
      },
      { key: "servers", label: "Servers", icon: "server", blurb: "Where its mail runs." },
    ],
  },
  {
    label: "Mail",
    items: [
      { key: "inbox", label: "Inbox", icon: "inbox", count: 38, blurb: "Mail that has arrived." },
      { key: "sent", label: "Sent", icon: "send", blurb: "Mail that has gone out." },
      {
        key: "attachments",
        label: "Attachments",
        icon: "attachment",
        blurb: "Files carried by mail.",
      },
      { key: "trash", label: "Trash", icon: "trash", blurb: "Deleted mail, kept for 30 days." },
    ],
  },
  {
    label: "Access",
    items: [
      { key: "keys", label: "API keys", icon: "key", count: 3, blurb: "Keys that call the API." },
      { key: "security", label: "Security", icon: "shield", blurb: "DKIM, SPF and DMARC." },
      {
        key: "alerts",
        label: "Alerts",
        icon: "bell",
        count: 2,
        blurb: "What needs your attention.",
      },
      {
        key: "settings",
        label: "Settings",
        icon: "settings",
        blurb: "The instance's configuration.",
      },
    ],
  },
];
const entries = groups.flatMap((g) => g.items);
const names = Object.keys(ICON_COVERAGE) as AsciiIconName[];

/** A sidebar entry that also closes the mobile sheet once you have gone where it points. */
function NavButton({
  entry,
  active,
  onSelect,
}: {
  entry: Entry;
  active: boolean;
  onSelect: () => void;
}) {
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuButton
      isActive={active}
      onClick={() => {
        onSelect();
        setOpenMobile(false);
      }}
    >
      <AsciiIcon name={entry.icon} size={20} active={active} shimmer={active} />
      <span>{entry.label}</span>
    </SidebarMenuButton>
  );
}

export function AsciiIconsDemo() {
  const [view, setView] = useState("inbox");
  const current = entries.find((e) => e.key === view) ?? entries[0];
  if (!current) return null;

  return (
    <Text render={<SidebarProvider className="min-h-stage" />} size="sm">
      <Sidebar className="top-10! h-stage!">
        <SidebarHeader className="p-4">
          <span className="px-2 pt-1 font-bold">haku.</span>
        </SidebarHeader>
        <SidebarContent className="gap-1 px-2">
          {groups.map((g) => (
            <SidebarGroup key={g.label}>
              <SidebarGroupLabel>{g.label}</SidebarGroupLabel>
              <SidebarMenu>
                {g.items.map((e) => (
                  <SidebarMenuItem key={e.key}>
                    <NavButton entry={e} active={view === e.key} onSelect={() => setView(e.key)} />
                    {e.count !== undefined && <SidebarMenuBadge>{e.count}</SidebarMenuBadge>}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ))}
        </SidebarContent>
        <SidebarFooter className="p-4">
          <Text render={<p className="px-2" />} size="xs" tone="muted">
            Hover or select an entry to play its icon.
          </Text>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0">
        <div className="flex h-12 items-center border-b border-border px-4 md:hidden">
          <SidebarTrigger />
        </div>
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-10 px-4 py-6 md:px-10 md:py-8">
          <PageHeader>
            <PageHeaderRow>
              <div className="flex items-center gap-6">
                <Text render={<div />} tone="foreground">
                  <AsciiIcon key={current.key} name={current.icon} size={120} active shimmer />
                </Text>
                <div>
                  <PageHeaderTitle>{current.label}</PageHeaderTitle>
                  <PageHeaderDescription>{current.blurb}</PageHeaderDescription>
                </div>
              </div>
            </PageHeaderRow>
          </PageHeader>

          <section className="flex flex-col gap-4">
            <Text variant="heading" level={2} size="sm">
              All icons
            </Text>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-7">
              {names.map((n) => (
                <Text
                  key={n}
                  render={
                    <button
                      type="button"
                      aria-label={`${n} icon`}
                      className="flex flex-col items-center gap-2 border border-border py-4 hover:bg-muted/60"
                    />
                  }
                  size="xs"
                  tone="muted"
                >
                  <AsciiIcon name={n} size={64} />
                  {n}
                </Text>
              ))}
            </div>
          </section>
        </div>
      </SidebarInset>
    </Text>
  );
}
