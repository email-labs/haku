// PROTOTYPE (#273): five navigation models for one-or-many mail servers (Instances named by Primary Domain) plus the Mail Account page, on shared in-memory screens. Throwaway; never merge to main.
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogConfirmField,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haku/ui/components/alert-dialog";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@haku/ui/components/breadcrumb";
import { Button } from "@haku/ui/components/button";
import { Card } from "@haku/ui/components/card";
import { Checkbox } from "@haku/ui/components/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@haku/ui/components/collapsible";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@haku/ui/components/command";
import { CopyField } from "@haku/ui/components/copy-field";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@haku/ui/components/dropdown-menu";
import { Empty, EmptyArt, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@haku/ui/components/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@haku/ui/components/field";
import { Glyph, type GlyphName } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { Kbd, KbdGroup } from "@haku/ui/components/kbd";
import { Ledger, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import {
  PageHeader,
  PageHeaderActions,
  PageHeaderDescription,
  PageHeaderRow,
  PageHeaderTitle,
} from "@haku/ui/components/page-header";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import { SegmentedControl } from "@haku/ui/components/segmented-control";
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
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
} from "@haku/ui/components/sidebar";
import { Sparkline } from "@haku/ui/components/sparkline";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Switch } from "@haku/ui/components/switch";
import { Tabs, TabsList, TabsTrigger } from "@haku/ui/components/tabs";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";

import { PrototypeSwitcher } from "../../prototype/variant-switcher";

// ---------------------------------------------------------------- route

const VARIANTS = [
  { key: "A", name: "Collapsible sidebar" },
  { key: "B", name: "Top switcher, flat sidebar" },
  { key: "C", name: "Overview rows, one page per server" },
  { key: "D", name: "Server tabs across the top" },
  { key: "E", name: "Command palette first" },
  { key: "M", name: "Mail Account page" },
] as const;

type Page = "overview" | "accounts" | "account" | "create" | "domains" | "domain" | "settings";
const PAGES: readonly Page[] = ["overview", "accounts", "account", "create", "domains", "domain", "settings"];

interface Search {
  variant: string;
  screen?: Page | undefined;
  org?: string | undefined;
}

export const Route = createFileRoute("/prototype/resource-pages-opus")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    variant: typeof s.variant === "string" ? s.variant : "A",
    screen: PAGES.includes(s.screen as Page) ? (s.screen as Page) : undefined,
    org: typeof s.org === "string" ? s.org : undefined,
  }),
  component: Prototype,
});

// ---------------------------------------------------------------- data

type Check = "passes" | "missing" | "mismatched" | "unknown";
interface DnsRecord {
  type: string;
  name: string;
  value: string;
  check: Check;
  purpose: string;
}
interface Domain {
  name: string;
  records: DnsRecord[];
}
interface Account {
  local: string;
  domain: string;
  usedMb: number;
  quotaMb: number;
  received: number[];
  sent: number[];
  lastSignIn: string;
}
interface Server {
  slug: string;
  primary: string;
  domains: Domain[];
  accounts: Account[];
  allowSelfDelete: boolean;
  quotaGb: number;
}
interface Org {
  slug: string;
  name: string;
  servers: Server[];
}

const slugOf = (domain: string) => domain.replace(/\./g, "-");
const isPending = (d: Domain) => d.records[0]?.check !== "passes";
const records = (name: string, pending = false): DnsRecord[] => [
  { type: "TXT", name: `_haku.${name}`, value: `haku-verify=${name.length}f3a9c1e7b2`, check: pending ? "missing" : "passes", purpose: "Ownership" },
  { type: "MX", name, value: "10 mx.haku.example.", check: pending ? "unknown" : "passes", purpose: "Receiving" },
  { type: "TXT", name, value: "v=spf1 include:_spf.haku.example ~all", check: pending ? "mismatched" : "passes", purpose: "SPF" },
  { type: "CNAME", name: `haku1._domainkey.${name}`, value: "haku1.dkim.haku.example.", check: pending ? "unknown" : "passes", purpose: "DKIM" },
  { type: "TXT", name: `_dmarc.${name}`, value: "v=DMARC1; p=quarantine", check: pending ? "missing" : "passes", purpose: "DMARC" },
];
const series = (seed: number) => Array.from({ length: 14 }, (_, i) => Math.round(8 + 6 * Math.sin(i / 2 + seed) + seed * 3));
const acct = (local: string, domain: string, usedMb: number, quotaMb = 5120, seed = 1, lastSignIn = "2 hours ago"): Account => ({
  local, domain, usedMb, quotaMb, received: series(seed), sent: series(seed + 1).map((n) => Math.round(n / 3)), lastSignIn,
});

const SEED: Org[] = [
  {
    slug: "northwind",
    name: "Northwind",
    servers: [
      {
        slug: "northwind-com",
        primary: "northwind.com",
        domains: [{ name: "northwind.com", records: records("northwind.com") }, { name: "northwind.co.uk", records: records("northwind.co.uk") }, { name: "nw.dev", records: records("nw.dev", true) }],
        accounts: [
          acct("anna", "northwind.com", 3810, 5120, 1, "12 minutes ago"),
          acct("billing", "northwind.com", 920, 2048, 2, "never"),
          acct("carlos", "northwind.co.uk", 1450, 5120, 3),
          acct("dana", "northwind.com", 4980, 5120, 4, "yesterday"),
          acct("hello", "northwind.co.uk", 230, 1024, 5, "3 days ago"),
          acct("support", "northwind.com", 2710, 10240, 6, "4 minutes ago"),
        ],
        allowSelfDelete: false,
        quotaGb: 50,
      },
      {
        slug: "northwind-shop",
        primary: "northwind.shop",
        domains: [{ name: "northwind.shop", records: records("northwind.shop") }],
        accounts: [acct("orders", "northwind.shop", 3120, 5120, 7, "1 hour ago"), acct("returns", "northwind.shop", 410, 2048, 8, "never")],
        allowSelfDelete: true,
        quotaGb: 10,
      },
      {
        slug: "nw-labs-io",
        primary: "nw-labs.io",
        domains: [{ name: "nw-labs.io", records: records("nw-labs.io", true) }],
        accounts: [],
        allowSelfDelete: false,
        quotaGb: 10,
      },
    ],
  },
  {
    slug: "acme",
    name: "Acme",
    servers: [
      {
        slug: "acme-com",
        primary: "acme.com",
        domains: [{ name: "acme.com", records: records("acme.com") }],
        accounts: [
          acct("ops", "acme.com", 1210, 5120, 9),
          acct("pat", "acme.com", 2890, 5120, 10, "5 minutes ago"),
          acct("sales", "acme.com", 640, 5120, 11, "2 days ago"),
          acct("wile", "acme.com", 4410, 5120, 12, "never"),
        ],
        allowSelfDelete: false,
        quotaGb: 20,
      },
    ],
  },
];

const checkState = { passes: "success", missing: "error", mismatched: "warning", unknown: "neutral" } as const;
const checkWord = { passes: "Passes", missing: "Missing", mismatched: "Mismatched", unknown: "Not checked" } as const;
const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;
const pagePath: Record<Page, (l: Loc) => string> = {
  overview: () => "",
  accounts: () => "/mail-accounts",
  account: (l) => `/mail-accounts/${l.account ?? ""}`,
  create: () => "/mail-accounts/new",
  domains: () => "/domains",
  domain: (l) => `/domains/${l.domain ?? ""}`,
  settings: () => "/settings",
};
const pageLabel: Record<Page, string> = {
  overview: "Overview",
  accounts: "Mail accounts",
  account: "Mail account",
  create: "New mail account",
  domains: "Domains",
  domain: "Domain",
  settings: "Settings",
};

// ---------------------------------------------------------------- state

interface Loc {
  org: string;
  server?: string | undefined;
  page: Page;
  domain?: string | undefined;
  account?: string | undefined;
}

function useConsole(initialOrg: string, initialPage: Page | undefined) {
  const [orgs, setOrgs] = useState<Org[]>(SEED);
  const firstOrg = orgs.find((o) => o.slug === initialOrg) ?? orgs[0]!;
  const [loc, setLoc] = useState<Loc>(() => initialLoc(firstOrg, initialPage));
  const org = orgs.find((o) => o.slug === loc.org) ?? orgs[0]!;
  const single = org.servers.length === 1;
  const server = org.servers.find((s) => s.slug === loc.server) ?? (single ? org.servers[0] : undefined);

  const go = (next: Partial<Loc>) =>
    setLoc((l) => {
      const merged = { ...l, ...next };
      const o = orgs.find((x) => x.slug === merged.org)!;
      // With one mail server, the organization page is that server: skip the overview.
      if (o.servers.length === 1) merged.server = o.servers[0]!.slug;
      if (merged.page === "overview" && o.servers.length === 1) merged.page = "accounts";
      if (merged.page !== "overview" && !merged.server) merged.server = o.servers[0]?.slug;
      return merged;
    });

  const switchOrg = (slug: string) => {
    const o = orgs.find((x) => x.slug === slug)!;
    setLoc(initialLoc(o, undefined));
  };

  const updateServer = (slug: string, fn: (s: Server) => Server) =>
    setOrgs((os) => os.map((o) => (o.slug !== loc.org ? o : { ...o, servers: o.servers.map((s) => (s.slug === slug ? fn(s) : s)) })));

  const actions = {
    addServer(domain: string) {
      const s: Server = { slug: slugOf(domain), primary: domain, domains: [{ name: domain, records: records(domain, true) }], accounts: [], allowSelfDelete: false, quotaGb: 10 };
      setOrgs((os) => os.map((o) => (o.slug === loc.org ? { ...o, servers: [...o.servers, s] } : o)));
      setLoc({ org: loc.org, server: s.slug, page: "domain", domain });
    },
    addDomain(serverSlug: string, domain: string) {
      updateServer(serverSlug, (s) => ({ ...s, domains: [...s.domains, { name: domain, records: records(domain, true) }] }));
      go({ server: serverSlug, page: "domain", domain });
    },
    checkDomain(serverSlug: string, domain: string) {
      updateServer(serverSlug, (s) => ({
        ...s,
        domains: s.domains.map((d) => (d.name !== domain ? d : { ...d, records: d.records.map((r) => ({ ...r, check: "passes" as Check })) })),
      }));
    },
    makePrimary(serverSlug: string, domain: string) {
      updateServer(serverSlug, (s) => ({ ...s, primary: domain }));
    },
    deleteDomain(serverSlug: string, domain: string) {
      const s = org.servers.find((x) => x.slug === serverSlug)!;
      if (s.domains.length === 1) return actions.deleteServer(serverSlug);
      updateServer(serverSlug, (x) => ({ ...x, domains: x.domains.filter((d) => d.name !== domain) }));
      go({ page: "domains", domain: undefined });
    },
    addAccount(serverSlug: string, a: Account) {
      updateServer(serverSlug, (s) => ({ ...s, accounts: [...s.accounts, a].sort((x, y) => x.local.localeCompare(y.local)) }));
    },
    deleteAccount(serverSlug: string, address: string) {
      updateServer(serverSlug, (s) => ({ ...s, accounts: s.accounts.filter((a) => `${a.local}@${a.domain}` !== address) }));
      go({ page: "accounts", account: undefined });
    },
    setSelfDelete(serverSlug: string, on: boolean) {
      updateServer(serverSlug, (s) => ({ ...s, allowSelfDelete: on }));
    },
    deleteServer(serverSlug: string) {
      setOrgs((os) => os.map((o) => (o.slug !== loc.org ? o : { ...o, servers: o.servers.filter((s) => s.slug !== serverSlug) })));
      setLoc({ org: loc.org, page: "overview" });
      toast.success("Deleted, with its domains, mail accounts and mail");
    },
  };

  const path = `/${org.slug}${server && loc.page !== "overview" ? `/${server.slug}` : ""}${pagePath[loc.page](loc)}`;
  return { orgs, org, single, server, loc, go, switchOrg, actions, path };
}
type Ctx = ReturnType<typeof useConsole>;

function initialLoc(o: Org, page: Page | undefined): Loc {
  const single = o.servers.length === 1;
  const s = o.servers[0];
  const p: Page = page ?? (single ? "accounts" : "overview");
  return {
    org: o.slug,
    server: single || p !== "overview" ? s?.slug : undefined,
    page: single && p === "overview" ? "accounts" : p,
    domain: p === "domain" ? (s?.domains.find(isPending) ?? s?.domains[0])?.name : undefined,
    account: p === "account" && s?.accounts[0] ? `${s.accounts[0].local}@${s.accounts[0].domain}` : undefined,
  };
}

// ---------------------------------------------------------------- root

function Prototype() {
  const { variant, screen, org } = Route.useSearch();
  const c = useConsole(org ?? "northwind", screen);
  return (
    <div className="min-h-svh bg-background">
      {variant === "M" ? (
        <MailAccountPage />
      ) : (
        <>
          {variant === "A" && <ShellA c={c} />}
          {variant === "B" && <ShellB c={c} />}
          {variant === "C" && <ShellC c={c} />}
          {variant === "D" && <ShellD c={c} />}
          {variant === "E" && <ShellE c={c} />}
        </>
      )}
      <PrototypeSwitcher variants={VARIANTS} current={variant} />
    </div>
  );
}

// ---------------------------------------------------------------- shared chrome

function AddressBar({ path }: { path: string }) {
  return (
    <Text render={<div className="flex items-center gap-2 border-b border-border px-4 py-2" />} size="xs" tone="muted">
      <Glyph name="globe" />
      <span>
        console.haku.example<Text render={<span />} tone="foreground">{path}</Text>
      </span>
    </Text>
  );
}

function OrgSwitcher({ c, compact = false }: { c: Ctx; compact?: boolean }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" className={cn("justify-start gap-2", !compact && "w-full")} />}>
        <Text render={<span className="grid size-6 place-items-center border border-input" />} size="xs" tone="foreground">
          {c.org.name.charAt(0)}
        </Text>
        <Text render={<span />} size="sm" tone="foreground">{c.org.name}</Text>
        <Glyph name="chevrons-vertical" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Organizations</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={c.org.slug} onValueChange={(v) => c.switchOrg(v as string)}>
            {c.orgs.map((o) => (
              <DropdownMenuRadioItem key={o.slug} value={o.slug}>
                {o.name} · {o.servers.length === 1 ? o.servers[0]!.primary : `${o.servers.length} mail servers`}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => toast("Prototype: create organization")}>
          <Glyph name="plus" /> Create organization
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Crumbs({ c, withServer = true }: { c: Ctx; withServer?: boolean }) {
  const { loc, server, single } = c;
  const items: { label: string; go?: (() => void) | undefined }[] = [{ label: c.org.name, go: single ? undefined : () => c.go({ page: "overview", server: undefined }) }];
  if (withServer && server && loc.page !== "overview") items.push({ label: server.primary, go: () => c.go({ page: "accounts" }) });
  if (loc.page === "account" || loc.page === "create") items.push({ label: "Mail accounts", go: () => c.go({ page: "accounts" }) });
  if (loc.page === "domain") items.push({ label: "Domains", go: () => c.go({ page: "domains" }) });
  if (loc.page !== "overview") items.push({ label: loc.page === "domain" ? (loc.domain ?? "") : loc.page === "account" ? (loc.account ?? "") : pageLabel[loc.page] });
  return (
    <Breadcrumb>
      <BreadcrumbList>
        {items.map((it, i) => (
          <span key={i} className="contents">
            {i > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem>
              {i === items.length - 1 || !it.go ? <BreadcrumbPage>{it.label}</BreadcrumbPage> : <BreadcrumbLink render={<button type="button" onClick={it.go} />}>{it.label}</BreadcrumbLink>}
            </BreadcrumbItem>
          </span>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

const SERVER_NAV: { page: Page; label: string; icon: GlyphName }[] = [
  { page: "accounts", label: "Mail accounts", icon: "mail" },
  { page: "domains", label: "Domains", icon: "globe" },
  { page: "settings", label: "Settings", icon: "settings" },
];
const sectionOf = (p: Page): Page => (p === "account" || p === "create" ? "accounts" : p === "domain" ? "domains" : p);

function Main({ c, children, crumbs = true }: { c: Ctx; children?: React.ReactNode; crumbs?: boolean }) {
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-6 md:px-10 md:py-8">
      {children}
      <Screen c={c} crumbs={crumbs} />
    </div>
  );
}

// ---------------------------------------------------------------- A: collapsible server per sidebar item

function ShellA({ c }: { c: Ctx }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const isOpen = (slug: string) => open[slug] ?? slug === c.server?.slug;
  return (
    <Text render={<SidebarProvider className="min-h-svh" />} size="sm">
      <Sidebar collapsible="none" className="h-svh! sticky top-0 border-r border-sidebar-border">
        <SidebarHeader className="gap-3 p-4">
          <Text variant="title" render={<span className="px-2" />}>haku.</Text>
          <OrgSwitcher c={c} />
        </SidebarHeader>
        <SidebarContent className="px-2">
          {c.single ? (
            <SidebarGroup>
              <SidebarGroupLabel>{c.server!.primary}</SidebarGroupLabel>
              <SidebarMenu>
                {SERVER_NAV.map((n) => (
                  <SidebarMenuItem key={n.page}>
                    <SidebarMenuButton isActive={sectionOf(c.loc.page) === n.page} onClick={() => c.go({ page: n.page })}>
                      <Glyph name={n.icon} />
                      <span>{n.label}</span>
                    </SidebarMenuButton>
                    {n.page === "accounts" && <SidebarMenuBadge>{c.server!.accounts.length}</SidebarMenuBadge>}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          ) : (
            <SidebarGroup>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton isActive={c.loc.page === "overview"} onClick={() => c.go({ page: "overview", server: undefined })}>
                    <Glyph name="home" />
                    <span>All mail servers</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
              <SidebarGroupLabel className="mt-4">Mail servers</SidebarGroupLabel>
              <SidebarMenu>
                {c.org.servers.map((s) => (
                  <Collapsible key={s.slug} open={isOpen(s.slug)} onOpenChange={(o) => setOpen((m) => ({ ...m, [s.slug]: o }))} render={<SidebarMenuItem />}>
                    <CollapsibleTrigger render={<SidebarMenuButton isActive={c.server?.slug === s.slug && c.loc.page !== "overview"} />}>
                      <span className="truncate">{s.primary}</span>
                      {s.domains.length > 1 && <Text render={<span className="ml-auto" />} size="xs" tone="muted">+{s.domains.length - 1}</Text>}
                      {s.domains.some(isPending) && <StatusMark state="warning" className="ml-auto" />}
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <SidebarMenuSub>
                        {SERVER_NAV.map((n) => (
                          <SidebarMenuSubItem key={n.page}>
                            <SidebarMenuSubButton
                              isActive={c.server?.slug === s.slug && sectionOf(c.loc.page) === n.page}
                              render={<button type="button" onClick={() => c.go({ server: s.slug, page: n.page })} />}
                            >
                              {n.label}
                              {n.page === "accounts" && <Text render={<span className="ml-auto" />} size="xs" tone="muted">{s.accounts.length}</Text>}
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        ))}
                      </SidebarMenuSub>
                    </CollapsibleContent>
                  </Collapsible>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          )}
          <SidebarGroup>
            <AddDomainButton c={c} className="w-full justify-start" />
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="p-4">
          <Text size="xs" tone="muted">you@northwind.com</Text>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <AddressBar path={c.path} />
        <Main c={c} />
      </SidebarInset>
    </Text>
  );
}

// ---------------------------------------------------------------- B: top switcher, flat sidebar

function ServerPicker({ c }: { c: Ctx }) {
  if (c.single) return <Text size="sm" tone="foreground">{c.server!.primary}</Text>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" className="gap-2" />}>
        <Text render={<span />} size="sm" tone="foreground">{c.loc.page === "overview" || !c.server ? "All mail servers" : c.server.primary}</Text>
        <Glyph name="chevrons-vertical" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Mail servers</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => c.go({ page: "overview", server: undefined })}>All mail servers</DropdownMenuItem>
          {c.org.servers.map((s) => (
            <DropdownMenuItem key={s.slug} onClick={() => c.go({ server: s.slug, page: c.loc.page === "overview" ? "accounts" : sectionOf(c.loc.page) })}>
              {s.primary}
              {s.domains.length > 1 && <Text render={<span className="ml-auto" />} size="xs" tone="muted">+{s.domains.length - 1} domains</Text>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => c.go({ page: "overview", server: undefined })}>
          <Glyph name="plus" /> Add a domain
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ShellB({ c }: { c: Ctx }) {
  const inServer = c.loc.page !== "overview";
  return (
    <Text render={<div className="flex min-h-svh flex-col" />} size="sm">
      <div className="flex items-center gap-1 border-b border-border px-4 py-2">
        <Text variant="title" render={<span className="pr-3" />}>haku.</Text>
        <OrgSwitcher c={c} compact />
        <Text tone="muted">/</Text>
        <ServerPicker c={c} />
      </div>
      <AddressBar path={c.path} />
      <div className="flex flex-1">
        {inServer && (
          <nav className="flex w-56 shrink-0 flex-col gap-1 border-r border-border p-3">
            {SERVER_NAV.map((n) => (
              <Button key={n.page} variant="ghost" className={cn("justify-start gap-2", sectionOf(c.loc.page) === n.page && "bg-muted")} onClick={() => c.go({ page: n.page })}>
                <Glyph name={n.icon} />
                {n.label}
              </Button>
            ))}
          </nav>
        )}
        <div className="min-w-0 flex-1">
          <Main c={c} crumbs={false} />
        </div>
      </div>
    </Text>
  );
}

// ---------------------------------------------------------------- C: overview rows, one long page per server

function ShellC({ c }: { c: Ctx }) {
  const sectioned = c.server && (c.loc.page === "accounts" || c.loc.page === "domains" || c.loc.page === "settings");
  return (
    <Text render={<div className="flex min-h-svh flex-col" />} size="sm">
      <div className="flex items-center gap-3 border-b border-border px-4 py-2">
        <Text variant="title">haku.</Text>
        <Crumbs c={c} />
        <span className="ml-auto">
          <OrgSwitcher c={c} compact />
        </span>
      </div>
      <AddressBar path={c.path} />
      {sectioned ? (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-12 px-4 py-6 md:px-10 md:py-8">
          <div className="flex flex-col gap-2">
            <PageHeader>
              <PageHeaderRow>
                <div>
                  <PageHeaderTitle>{c.server!.primary}</PageHeaderTitle>
                  <PageHeaderDescription>
                    {c.server!.domains.length > 1 ? `Also receives mail for ${c.server!.domains.filter((d) => d.name !== c.server!.primary).map((d) => d.name).join(", ")}.` : "Everything for this domain on one page."}
                  </PageHeaderDescription>
                </div>
              </PageHeaderRow>
            </PageHeader>
            <div className="flex gap-4">
              {SERVER_NAV.map((n) => (
                <Button key={n.page} variant="link" onClick={() => document.getElementById(`c-${n.page}`)?.scrollIntoView({ behavior: "smooth" })}>
                  {n.label}
                </Button>
              ))}
            </div>
          </div>
          <section id="c-accounts"><AccountsScreen c={c} level={2} /></section>
          <section id="c-domains"><DomainsScreen c={c} level={2} /></section>
          <section id="c-settings"><SettingsScreen c={c} level={2} /></section>
        </div>
      ) : (
        <Main c={c} crumbs={false} />
      )}
    </Text>
  );
}

// ---------------------------------------------------------------- D: server tabs across the top

function ShellD({ c }: { c: Ctx }) {
  return (
    <Text render={<div className="flex min-h-svh flex-col" />} size="sm">
      <div className="flex items-center gap-3 px-4 pt-3">
        <Text variant="title">haku.</Text>
        <OrgSwitcher c={c} compact />
      </div>
      {!c.single && (
        <div className="flex items-end gap-0 overflow-x-auto border-b border-border px-4 pt-3">
          {[{ slug: "", primary: "Overview" }, ...c.org.servers].map((s) => {
            const active = s.slug === "" ? c.loc.page === "overview" : c.loc.page !== "overview" && c.server?.slug === s.slug;
            return (
              <button
                key={s.slug}
                type="button"
                onClick={() => (s.slug === "" ? c.go({ page: "overview", server: undefined }) : c.go({ server: s.slug, page: c.loc.page === "overview" ? "accounts" : sectionOf(c.loc.page) }))}
                className={cn("-mb-px border border-transparent px-4 py-2", active ? "border-border border-b-background bg-background" : "opacity-60 hover:opacity-100")}
              >
                <Text size="sm" tone={active ? "foreground" : "muted"}>{s.primary}</Text>
              </button>
            );
          })}
          <AddDomainButton c={c} className="mb-1 ml-2" />
        </div>
      )}
      {c.loc.page !== "overview" && c.server && (
        <div className="border-b border-border px-4 py-2">
          <Tabs value={sectionOf(c.loc.page)} onValueChange={(v) => c.go({ page: v as Page })}>
            <TabsList>
              {SERVER_NAV.map((n) => (
                <TabsTrigger key={n.page} value={n.page}>{c.single && n.page === "accounts" ? `${c.server!.primary} · ${n.label}` : n.label}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      <AddressBar path={c.path} />
      <Main c={c} crumbs={c.loc.page === "account" || c.loc.page === "domain" || c.loc.page === "create"} />
    </Text>
  );
}

// ---------------------------------------------------------------- E: command palette first

function ShellE({ c }: { c: Ctx }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const run = (fn: () => void) => () => {
    fn();
    setOpen(false);
  };
  return (
    <Text render={<div className="flex min-h-svh flex-col" />} size="sm">
      <div className="flex items-center gap-3 border-b border-border px-4 py-2">
        <Text variant="title">haku.</Text>
        <Crumbs c={c} />
        <Text
          render={<Button variant="outline" className="ml-auto w-72 justify-start" onClick={() => setOpen(true)} />}
          size="sm"
          tone="muted"
        >
          <Glyph name="search" data-icon="inline-start" />
          Go to or do anything
          <KbdGroup className="ml-auto">
            <Kbd>⌘</Kbd>
            <Kbd>K</Kbd>
          </KbdGroup>
        </Text>
      </div>
      <AddressBar path={c.path} />
      <Main c={c} crumbs={false} />
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Type a domain, an address or a command" />
        <CommandList>
          <CommandEmpty>Nothing matches.</CommandEmpty>
          {c.org.servers.map((s) => (
            <CommandGroup key={s.slug} heading={c.single ? s.primary : `Mail server ${s.primary}`}>
              {SERVER_NAV.map((n) => (
                <CommandItem key={n.page} value={`${s.primary} ${n.label}`} onSelect={run(() => c.go({ server: s.slug, page: n.page }))}>
                  <Glyph name={n.icon} />
                  {n.label} <Text tone="muted" size="xs">{s.primary}</Text>
                </CommandItem>
              ))}
              <CommandItem value={`${s.primary} new mail account create`} onSelect={run(() => c.go({ server: s.slug, page: "create" }))}>
                <Glyph name="plus" /> New mail account <Text tone="muted" size="xs">@{s.primary}</Text>
              </CommandItem>
              {s.domains.map((d) => (
                <CommandItem key={d.name} value={`domain ${d.name}`} onSelect={run(() => c.go({ server: s.slug, page: "domain", domain: d.name }))}>
                  <Glyph name="globe" /> {d.name}
                  {isPending(d) && <StatusMark state="warning">Pending</StatusMark>}
                </CommandItem>
              ))}
              {s.accounts.map((a) => (
                <CommandItem key={a.local + a.domain} value={`${a.local}@${a.domain}`} onSelect={run(() => c.go({ server: s.slug, page: "account", account: `${a.local}@${a.domain}` }))}>
                  <Glyph name="mail" /> {a.local}@{a.domain}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
          <CommandGroup heading="Organization">
            {!c.single && <CommandItem onSelect={run(() => c.go({ page: "overview", server: undefined }))}><Glyph name="home" /> All mail servers</CommandItem>}
            {c.orgs.filter((o) => o.slug !== c.org.slug).map((o) => (
              <CommandItem key={o.slug} onSelect={run(() => c.switchOrg(o.slug))}>
                <Glyph name="layout" /> Switch to {o.name}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </Text>
  );
}

// ---------------------------------------------------------------- screens

function Screen({ c, crumbs }: { c: Ctx; crumbs: boolean }) {
  const { loc, server } = c;
  const head = crumbs ? <Crumbs c={c} /> : null;
  if (loc.page === "overview" || !server) return <OverviewScreen c={c} />;
  return (
    <div className="flex flex-col gap-6">
      {head}
      {loc.page === "accounts" && <AccountsScreen c={c} />}
      {loc.page === "account" && <AccountScreen c={c} />}
      {loc.page === "create" && <CreateScreen c={c} />}
      {loc.page === "domains" && <DomainsScreen c={c} />}
      {loc.page === "domain" && <DomainScreen c={c} />}
      {loc.page === "settings" && <SettingsScreen c={c} />}
    </div>
  );
}

function Title({ level, children, description, actions }: { level: 1 | 2; children: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <PageHeader>
      <PageHeaderRow>
        <div>
          {level === 1 ? <PageHeaderTitle>{children}</PageHeaderTitle> : <Text variant="heading" level={2} render={<h2 />}>{children}</Text>}
          {description && <PageHeaderDescription>{description}</PageHeaderDescription>}
        </div>
        {actions && <PageHeaderActions>{actions}</PageHeaderActions>}
      </PageHeaderRow>
    </PageHeader>
  );
}

function AddDomainButton({ c, className }: { c: Ctx; className?: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  return (
    <>
      <Button variant="outline" className={className} onClick={() => setOpen(true)}>
        Add a domain
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add a domain</AlertDialogTitle>
            <AlertDialogDescription>
              It gets its own mail accounts and storage. To share mail accounts with a domain you already have, add it from that domain's Settings instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field>
            <FieldLabel htmlFor="new-domain">Domain</FieldLabel>
            <Input id="new-domain" placeholder="example.com" value={name} onChange={(e) => setName(e.target.value.trim().toLowerCase())} />
            <FieldDescription>Address: /{c.org.slug}/{name ? slugOf(name) : "example-com"}</FieldDescription>
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)}
              onClick={() => {
                c.actions.addServer(name);
                setName("");
              }}
            >
              Add domain
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function OverviewScreen({ c }: { c: Ctx }) {
  const servers = c.org.servers;
  if (servers.length === 0)
    return (
      <Empty className="border border-dashed border-border p-8">
        <EmptyArt />
        <EmptyHeader>
          <EmptyTitle>No domains yet</EmptyTitle>
          <EmptyDescription>Add a domain to start receiving mail for it.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <AddDomainButton c={c} />
        </EmptyContent>
      </Empty>
    );
  const used = servers.reduce((n, s) => n + s.accounts.reduce((m, a) => m + a.usedMb, 0), 0);
  return (
    <>
      <Title level={1} description={`${servers.length} mail servers, each named by its primary domain.`} actions={<AddDomainButton c={c} />}>
        {c.org.name}
      </Title>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="gap-1 p-4">
          <Text variant="caption">Mail accounts</Text>
          <Text variant="stat">{servers.reduce((n, s) => n + s.accounts.length, 0)}</Text>
        </Card>
        <Card className="gap-1 p-4">
          <Text variant="caption">Domains</Text>
          <Text variant="stat">{servers.reduce((n, s) => n + s.domains.length, 0)}</Text>
        </Card>
        <Card className="gap-1 p-4">
          <Text variant="caption">Storage used</Text>
          <Text variant="stat">{gb(used)}</Text>
        </Card>
      </div>
      <Ledger columns="1fr 10rem 7rem 7rem 1rem" minWidth="40rem">
        <LedgerHeader>
          <Text size="xs" tone="muted">Mail server</Text>
          <Text size="xs" tone="muted">Domains</Text>
          <Text size="xs" tone="muted">Mail accounts</Text>
          <Text size="xs" tone="muted">Storage</Text>
          <span />
        </LedgerHeader>
        {servers.map((s) => {
          const pending = s.domains.filter(isPending).length;
          return (
            <LedgerRow key={s.slug} onClick={() => c.go({ server: s.slug, page: pending && s.accounts.length === 0 ? "domains" : "accounts" })}>
              <LedgerCell>
                <Text tone="foreground">{s.primary}</Text>
                <Text variant="caption" render={<div />}>/{c.org.slug}/{s.slug}</Text>
              </LedgerCell>
              <LedgerCell>
                {pending ? <StatusMark state="warning">{pending} pending</StatusMark> : <Text size="sm" tone="muted">{s.domains.length === 1 ? "1 domain" : `${s.domains.length} domains`}</Text>}
              </LedgerCell>
              <Text render={<LedgerCell />} size="sm" tone="muted" numeric>{s.accounts.length}</Text>
              <Text render={<LedgerCell />} size="sm" tone="muted" numeric>{gb(s.accounts.reduce((n, a) => n + a.usedMb, 0))}</Text>
              <Glyph name="caret-right" />
            </LedgerRow>
          );
        })}
      </Ledger>
    </>
  );
}

function AccountsScreen({ c, level = 1 }: { c: Ctx; level?: 1 | 2 }) {
  const s = c.server!;
  const [q, setQ] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const admitted = s.domains.filter((d) => !isPending(d));
  const rows = s.accounts.filter((a) => `${a.local}@${a.domain}`.startsWith(q));
  return (
    <>
      <Title
        level={level}
        description={c.single || level === 2 ? "Mailboxes people sign in to." : `Mailboxes on ${s.primary}${s.domains.length > 1 ? " and its other domains" : ""}.`}
        actions={
          <Button disabled={admitted.length === 0} onClick={() => c.go({ page: "create" })}>
            <Glyph name="plus" data-icon="inline-start" /> New mail account
          </Button>
        }
      >
        Mail accounts
      </Title>
      {s.accounts.length === 0 ? (
        <Empty className="border border-dashed border-border p-8">
          <EmptyArt />
          <EmptyHeader>
            <EmptyTitle>{admitted.length ? "No mail accounts yet" : "Waiting for the domain"}</EmptyTitle>
            <EmptyDescription>
              {admitted.length ? "Create the first mailbox." : `Publish the DNS records for ${s.primary} first. Mail accounts can be created once its ownership record passes.`}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {admitted.length ? (
              <Button onClick={() => c.go({ page: "create" })}>New mail account</Button>
            ) : (
              <Button onClick={() => c.go({ page: "domain", domain: s.primary })}>Open DNS records</Button>
            )}
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <Input placeholder="Search by address" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
          <Ledger columns="1fr 12rem 8rem 1rem" minWidth="38rem">
            <LedgerHeader>
              <Text size="xs" tone="muted">Address</Text>
              <Text size="xs" tone="muted">Storage</Text>
              <Text size="xs" tone="muted">Last sign-in</Text>
              <span />
            </LedgerHeader>
            {rows.map((a) => {
              const addr = `${a.local}@${a.domain}`;
              return (
                <LedgerRow key={addr} onClick={() => c.go({ page: "account", account: addr })}>
                  <LedgerCell>{addr}</LedgerCell>
                  <LedgerCell>
                    <ProgressBar label={`Storage for ${addr}`} hideLabel value={a.usedMb} max={a.quotaMb} valueText={`${gb(a.usedMb)} of ${gb(a.quotaMb)}`} color={a.usedMb / a.quotaMb > 0.9 ? "var(--warning)" : "var(--foreground)"} />
                    <Text variant="caption">{gb(a.usedMb)} of {gb(a.quotaMb)}</Text>
                  </LedgerCell>
                  <Text render={<LedgerCell />} size="sm" tone="muted">{a.lastSignIn}</Text>
                  {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- prototype */}
                  <span onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Actions for ${addr}`} />}>
                        <Glyph name="more-vertical" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem onClick={() => toast("Prototype: password reset")}>Reset password</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => toast("Prototype: setup link issued")}>Create setup link</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => c.go({ page: "account", account: addr })}>Statistics and storage</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => setDeleting(addr)}>Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </span>
                </LedgerRow>
              );
            })}
          </Ledger>
          {rows.length === 0 && <Text tone="muted">No mail accounts start with “{q}”.</Text>}
        </>
      )}
      <DeleteAccountDialog address={deleting} onClose={() => setDeleting(null)} onDelete={(a) => c.actions.deleteAccount(s.slug, a)} />
    </>
  );
}

function DeleteAccountDialog({ address, onClose, onDelete }: { address: string | null; onClose: () => void; onDelete: (a: string) => void }) {
  return (
    <AlertDialog open={address !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent confirmText={address ?? ""}>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {address}?</AlertDialogTitle>
          <AlertDialogDescription>Its mail is deleted with it. This cannot be undone.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogConfirmField />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              onDelete(address!);
              onClose();
              toast.success(`Deleted ${address}`);
            }}
          >
            Delete mail account
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AccountScreen({ c }: { c: Ctx }) {
  const s = c.server!;
  const a = s.accounts.find((x) => `${x.local}@${x.domain}` === c.loc.account);
  const [deleting, setDeleting] = useState<string | null>(null);
  if (!a) return <Text tone="muted">That mail account no longer exists.</Text>;
  const addr = `${a.local}@${a.domain}`;
  return (
    <>
      <Title
        level={1}
        description={`Last signed in ${a.lastSignIn}.`}
        actions={
          <>
            <Button variant="outline" onClick={() => toast("Prototype: password reset")}>Reset password</Button>
            <Button variant="outline" onClick={() => toast("Prototype: setup link issued")}>Create setup link</Button>
            <Button variant="destructive" onClick={() => setDeleting(addr)}>Delete</Button>
          </>
        }
      >
        {addr}
      </Title>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card className="gap-2 p-4">
          <Text variant="caption">Received, 14 days</Text>
          <Text variant="stat">{a.received.reduce((n, x) => n + x, 0)}</Text>
          <Sparkline label="received" data={a.received} />
        </Card>
        <Card className="gap-2 p-4">
          <Text variant="caption">Sent, 14 days</Text>
          <Text variant="stat">{a.sent.reduce((n, x) => n + x, 0)}</Text>
          <Sparkline label="sent" data={a.sent} />
        </Card>
      </div>
      <Card className="gap-3 p-4">
        <div className="flex items-center justify-between">
          <Text variant="caption">Storage</Text>
          <Button variant="outline" onClick={() => toast("Prototype: change storage quota")}>Change quota</Button>
        </div>
        <ProgressBar label="Storage used" value={a.usedMb} max={a.quotaMb} valueText={`${gb(a.usedMb)} of ${gb(a.quotaMb)}`} color="var(--foreground)" />
      </Card>
      <DeleteAccountDialog address={deleting} onClose={() => setDeleting(null)} onDelete={(x) => c.actions.deleteAccount(s.slug, x)} />
    </>
  );
}

function CreateScreen({ c }: { c: Ctx }) {
  const s = c.server!;
  const admitted = s.domains.filter((d) => !isPending(d));
  const [local, setLocal] = useState("");
  const [domain, setDomain] = useState(admitted[0]?.name ?? "");
  const [quota, setQuota] = useState("");
  const [link, setLink] = useState(true);
  const [done, setDone] = useState<{ addr: string; password: string; link?: string | undefined } | null>(null);
  const password = useMemo(() => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 7)).join("-"), [done === null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (admitted.length === 0)
    return (
      <Empty className="border border-dashed border-border p-8">
        <EmptyHeader>
          <EmptyTitle>Add a domain first</EmptyTitle>
          <EmptyDescription>{s.primary} has not passed its ownership check yet.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => c.go({ page: "domain", domain: s.primary })}>Open DNS records</Button>
        </EmptyContent>
      </Empty>
    );
  return (
    <>
      <Title level={1} description="Haku generates the password and shows it once.">New mail account</Title>
      <FieldGroup className="max-w-lg">
        <Field>
          <FieldLabel htmlFor="local">Address</FieldLabel>
          <div className="flex items-center gap-2">
            <Input id="local" placeholder="name" value={local} onChange={(e) => setLocal(e.target.value.toLowerCase())} />
            <Text tone="muted">@</Text>
            {admitted.length === 1 ? (
              <Text tone="foreground">{domain}</Text>
            ) : (
              <SegmentedControl aria-label="Domain" value={domain} onValueChange={(v) => setDomain(v as string)} options={admitted.map((d) => ({ value: d.name, label: d.name }))} />
            )}
          </div>
          {s.domains.some(isPending) && <FieldDescription>Pending domains appear here once their ownership record passes.</FieldDescription>}
        </Field>
        <Field>
          <FieldLabel htmlFor="quota">Storage quota, GB</FieldLabel>
          <Input id="quota" placeholder="5 (default)" value={quota} onChange={(e) => setQuota(e.target.value)} />
        </Field>
        <Field orientation="horizontal">
          <Checkbox id="link" checked={link} onCheckedChange={(v) => setLink(Boolean(v))} />
          <div>
            <FieldLabel htmlFor="link">Also create a setup link</FieldLabel>
            <FieldDescription>The person sets their own password with it. Works once, for 7 days.</FieldDescription>
          </div>
        </Field>
        <div className="flex gap-2">
          <Button
            disabled={!/^[a-z0-9._-]+$/.test(local) || s.accounts.some((a) => a.local === local && a.domain === domain)}
            onClick={() => {
              const addr = `${local}@${domain}`;
              c.actions.addAccount(s.slug, acct(local, domain, 0, (Number(quota) || 5) * 1024, local.length, "never"));
              setDone({ addr, password, link: link ? `https://console.haku.example/mail-account/setup#${Math.random().toString(36).slice(2, 14)}` : undefined });
            }}
          >
            Create mail account
          </Button>
          <Button variant="outline" onClick={() => c.go({ page: "accounts" })}>Cancel</Button>
        </div>
      </FieldGroup>
      <AlertDialog open={done !== null}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{done?.addr} is ready</AlertDialogTitle>
            <AlertDialogDescription>Copy the password now. It is not shown again.</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-3">
            <CopyField label="Password" value={done?.password ?? ""} secret />
            {done?.link && <CopyField label="Setup link, expires in 7 days" value={done.link} />}
            <div className="grid grid-cols-2 gap-3">
              <CopyField label="IMAP" value="mail.haku.example:993" />
              <CopyField label="SMTP" value="mail.haku.example:465" />
            </div>
          </div>
          <AlertDialogFooter>
            <Button
              onClick={() => {
                const addr = done!.addr;
                setDone(null);
                c.go({ page: "account", account: addr });
              }}
            >
              Done
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function DomainsScreen({ c, level = 1 }: { c: Ctx; level?: 1 | 2 }) {
  const s = c.server!;
  return (
    <>
      <Title
        level={level}
        description={s.domains.length === 1 ? "Mail for this domain arrives here. Add another domain to share these mail accounts and storage." : `${s.domains.length} domains share these mail accounts and storage.`}
        actions={<Button variant="outline" onClick={() => c.go({ page: "settings" })}>Add another domain here</Button>}
      >
        Domains
      </Title>
      <Ledger columns="1fr 10rem 6rem 1rem" minWidth="34rem">
        <LedgerHeader>
          <Text size="xs" tone="muted">Domain</Text>
          <Text size="xs" tone="muted">Status</Text>
          <Text size="xs" tone="muted">Records</Text>
          <span />
        </LedgerHeader>
        {s.domains.map((d) => (
          <LedgerRow key={d.name} onClick={() => c.go({ page: "domain", domain: d.name })}>
            <LedgerCell>
              {d.name} {d.name === s.primary && <Text variant="caption">primary</Text>}
            </LedgerCell>
            <LedgerCell>
              {isPending(d) ? <StatusMark state="warning">Pending</StatusMark> : d.records.every((r) => r.check === "passes") ? <StatusMark state="success">Ready</StatusMark> : <StatusMark state="warning">Needs attention</StatusMark>}
            </LedgerCell>
            <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
              {d.records.filter((r) => r.check === "passes").length} of {d.records.length}
            </Text>
            <Glyph name="caret-right" />
          </LedgerRow>
        ))}
      </Ledger>
      {/* Pending domains show their records inline so the next step is visible from the list. */}
      {s.domains.filter(isPending).map((d) => (
        <div key={d.name} className="flex flex-col gap-3">
          <Text variant="heading" level={3} render={<h3 />}>{d.name} is pending</Text>
          <Text tone="muted">Publish the ownership record at your DNS provider. Mail accounts can be created once it passes.</Text>
          <RecordCard r={d.records[0]!} />
          <div>
            <CheckButton onCheck={() => c.actions.checkDomain(s.slug, d.name)} />
          </div>
        </div>
      ))}
    </>
  );
}

function CheckButton({ onCheck }: { onCheck: () => void }) {
  const [busy, setBusy] = useState(false);
  return busy ? (
    <StatusMark state="loading">Checking</StatusMark>
  ) : (
    <Button
      variant="outline"
      onClick={() => {
        setBusy(true);
        setTimeout(() => {
          setBusy(false);
          onCheck();
          toast.success("Records checked");
        }, 1200);
      }}
    >
      Check now
    </Button>
  );
}

function RecordCard({ r }: { r: DnsRecord }) {
  return (
    <Card className={cn("gap-0 py-0", r.check === "missing" && "border-destructive/50")}>
      <div className="flex items-center gap-4 border-b border-border px-4 py-3">
        <Text render={<span className="w-16" />}>{r.type}</Text>
        <Text tone="muted" size="xs">{r.purpose}</Text>
        <StatusMark state={checkState[r.check]} className="ml-auto">{checkWord[r.check]}</StatusMark>
      </div>
      <div className="grid gap-4 px-4 py-4 sm:grid-cols-2">
        <CopyField label="Name" value={r.name} />
        <CopyField label="Value" value={r.value} />
      </div>
    </Card>
  );
}

function DomainScreen({ c }: { c: Ctx }) {
  const s = c.server!;
  const d = s.domains.find((x) => x.name === c.loc.domain);
  const [deleting, setDeleting] = useState(false);
  if (!d) return <Text tone="muted">That domain no longer exists.</Text>;
  const accounts = s.accounts.filter((a) => a.domain === d.name).length;
  const blocked = accounts > 0 ? `It still has ${accounts} mail accounts.` : d.name === s.primary && s.domains.length > 1 ? "Make another domain primary first." : null;
  return (
    <>
      <Title
        level={1}
        description={isPending(d) ? "Pending: publish the ownership record, then check." : "Haku checks these records when the page opens."}
        actions={<CheckButton onCheck={() => c.actions.checkDomain(s.slug, d.name)} />}
      >
        {d.name}
      </Title>
      <div className="flex flex-col gap-4">
        {d.records.map((r) => <RecordCard key={r.type + r.name} r={r} />)}
      </div>
      <Card className="flex-row items-center justify-between gap-4 p-4">
        <div>
          <Text tone="foreground" render={<div />}>Delete this domain</Text>
          <Text variant="caption">{blocked ?? (s.domains.length === 1 ? "This is the only domain here, so its mail server goes too." : "Its records stop being checked.")}</Text>
        </div>
        <Button variant="destructive" disabled={blocked !== null} onClick={() => setDeleting(true)}>Delete domain</Button>
      </Card>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent confirmText={d.name}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {d.name}?</AlertDialogTitle>
            <AlertDialogDescription>Mail sent to it will bounce.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogConfirmField />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => c.actions.deleteDomain(s.slug, d.name)}>Delete domain</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SettingsScreen({ c, level = 1 }: { c: Ctx; level?: 1 | 2 }) {
  const s = c.server!;
  const [adding, setAdding] = useState("");
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <Title level={level}>Settings</Title>
      <FieldGroup className="max-w-2xl">
        <Field>
          <FieldLabel htmlFor="slug">Address in links</FieldLabel>
          <Input id="slug" defaultValue={s.slug} />
          <FieldDescription>Changing it breaks existing links, scripts and CLI commands that use /{c.org.slug}/{s.slug}.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Storage</FieldLabel>
          <Text tone="foreground">{s.quotaGb} GB shared by every mail account here</Text>
        </Field>
        <Field>
          <FieldLabel>Domains on this mail server</FieldLabel>
          <div className="flex flex-col gap-2">
            {s.domains.map((d) => (
              <div key={d.name} className="flex items-center gap-3 border border-border px-3 py-2">
                <Text tone="foreground">{d.name}</Text>
                {isPending(d) && <StatusMark state="warning">Pending</StatusMark>}
                {d.name === s.primary ? (
                  <Text variant="caption" className="ml-auto">Primary</Text>
                ) : (
                  <Button variant="outline" className="ml-auto" disabled={isPending(d)} onClick={() => c.actions.makePrimary(s.slug, d.name)}>Make primary</Button>
                )}
              </div>
            ))}
            <div className="flex gap-2">
              <Input placeholder="another-domain.com" value={adding} onChange={(e) => setAdding(e.target.value.trim().toLowerCase())} />
              <Button
                variant="outline"
                disabled={!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(adding)}
                onClick={() => {
                  c.actions.addDomain(s.slug, adding);
                  setAdding("");
                }}
              >
                Add to this mail server
              </Button>
            </div>
            <FieldDescription>Domains added here share these mail accounts, storage and limits.</FieldDescription>
          </div>
        </Field>
        <Field orientation="horizontal">
          <Switch id="selfdel" checked={s.allowSelfDelete} onCheckedChange={(v) => c.actions.setSelfDelete(s.slug, v)} />
          <div>
            <FieldLabel htmlFor="selfdel">Allow mail accounts to delete themselves</FieldLabel>
            <FieldDescription>From their Mail Account page. Off keeps a mailbox after its person leaves.</FieldDescription>
          </div>
        </Field>
      </FieldGroup>
      <Card className="flex-row items-center justify-between gap-4 border-destructive/50 p-4">
        <div>
          <Text tone="foreground" render={<div />}>Delete {s.primary}</Text>
          <Text variant="caption">Deletes its {s.domains.length} domains, {s.accounts.length} mail accounts and all their mail.</Text>
        </div>
        <Button variant="destructive" onClick={() => setDeleting(true)}>Delete</Button>
      </Card>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent confirmText={s.primary}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {s.primary} and everything in it?</AlertDialogTitle>
            <AlertDialogDescription>This deletes its domains, mail accounts and all mail. It cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogConfirmField />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => c.actions.deleteServer(s.slug)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ---------------------------------------------------------------- M: Mail Account page (/mail-account)

type MStage = "confirm" | "set" | "page";

function MailAccountPage() {
  const [stage, setStage] = useState<MStage>("confirm");
  const [pw, setPw] = useState("");
  const [allowDelete, setAllowDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const a = SEED[0]!.servers[0]!.accounts[0]!;
  const addr = `${a.local}@${a.domain}`;
  const pwError = pw.length === 0 ? null : pw.length < 12 ? "Use at least 12 characters." : ["password1234", "correcthorse"].includes(pw) ? "That password is on a list of common passwords. Choose another." : null;

  const frame = (path: string, body: React.ReactNode) => (
    <Text render={<div className="flex min-h-svh flex-col" />} size="sm">
      <AddressBar path={path} />
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        <Text variant="title">haku.</Text>
        <Text tone="muted">Northwind</Text>
        <Text tone="muted" className="ml-auto">{addr}</Text>
      </div>
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 py-8">{body}</div>
      <div className="fixed top-16 right-4 flex gap-2">
        <SegmentedControl aria-label="Stage" value={stage} onValueChange={(v) => setStage(v as MStage)} options={[{ value: "confirm", label: "Link" }, { value: "set", label: "Set password" }, { value: "page", label: "Page" }]} />
      </div>
    </Text>
  );

  if (stage === "confirm")
    return frame("/mail-account/setup#•••", (
      <Empty className="p-8">
        <EmptyArt />
        <EmptyHeader>
          <EmptyTitle>Set the password for {addr}</EmptyTitle>
          <EmptyDescription>This link works once. Continue to choose your password.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => setStage("set")}>Continue</Button>
        </EmptyContent>
      </Empty>
    ));
  if (stage === "set")
    return frame("/mail-account/setup", (
      <>
        <Title level={1} description="12 to 128 characters.">Choose a password</Title>
        <Field>
          <FieldLabel htmlFor="newpw">New password</FieldLabel>
          <Input id="newpw" type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
          {pwError && <Text tone="destructive" size="xs">{pwError}</Text>}
        </Field>
        <div>
          <Button disabled={pw.length < 12 || pwError !== null} onClick={() => setStage("page")}>Set password</Button>
        </div>
      </>
    ));
  if (deleted)
    return frame("/mail-account/sign-in", <Text tone="muted">{addr} was deleted with its mail.</Text>);
  return frame("/mail-account", (
    <>
      <Title level={1} description={`Northwind · last signed in ${a.lastSignIn}`}>{addr}</Title>
      <section className="flex flex-col gap-3">
        <Text variant="heading" level={2} render={<h2 />}>Connect a mail app</Text>
        <div className="grid gap-3 sm:grid-cols-2">
          <CopyField label="IMAP server" value="mail.haku.example" />
          <CopyField label="IMAP port, TLS" value="993" />
          <CopyField label="SMTP server" value="mail.haku.example" />
          <CopyField label="SMTP port, TLS" value="465" />
          <CopyField label="Username" value={addr} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={() => toast("Prototype: downloads northwind.mobileconfig")}>Download Apple profile</Button>
          <Text variant="caption">Thunderbird and most other apps find these settings on their own once you enter your address.</Text>
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <Text variant="heading" level={2} render={<h2 />}>Statistics</Text>
        <div className="grid gap-4 sm:grid-cols-2">
          <Card className="gap-2 p-4">
            <Text variant="caption">Received, 14 days</Text>
            <Text variant="stat">{a.received.reduce((n, x) => n + x, 0)}</Text>
            <Sparkline label="received" data={a.received} />
          </Card>
          <Card className="gap-2 p-4">
            <Text variant="caption">Sent, 14 days</Text>
            <Text variant="stat">{a.sent.reduce((n, x) => n + x, 0)}</Text>
            <Sparkline label="sent" data={a.sent} />
          </Card>
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <Text variant="heading" level={2} render={<h2 />}>Storage</Text>
        <ProgressBar label="Storage used" value={a.usedMb} max={a.quotaMb} valueText={`${gb(a.usedMb)} of ${gb(a.quotaMb)}`} color="var(--foreground)" />
      </section>
      <section className="flex flex-col gap-3">
        <Text variant="heading" level={2} render={<h2 />}>Password</Text>
        <div className="flex max-w-md gap-2">
          <Input type="password" placeholder="New password" aria-label="New password" />
          <Button variant="outline" onClick={() => toast.success("Password changed")}>Change</Button>
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <Text variant="heading" level={2} render={<h2 />}>Delete this mail account</Text>
          <Text variant="caption" className="ml-auto">prototype: instance allows it</Text>
          <Switch aria-label="Prototype: instance allows self-delete" checked={allowDelete} onCheckedChange={setAllowDelete} />
        </div>
        {allowDelete ? (
          <div>
            <Button variant="destructive" onClick={() => setDeleting(true)}>Delete mail account</Button>
          </div>
        ) : (
          <Text tone="muted">Ask whoever manages Northwind's mail to delete it.</Text>
        )}
      </section>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent confirmText={addr}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {addr}?</AlertDialogTitle>
            <AlertDialogDescription>All its mail is deleted and you are signed out. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogConfirmField />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => setDeleted(true)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  ));
}
