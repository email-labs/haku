// PROTOTYPE (#273): Polished console variant A (collapsible sidebar per mail server) and Mail Account page M. Throwaway; never merge to main.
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@haku/ui/components/collapsible";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haku/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@haku/ui/components/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haku/ui/components/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { Kbd, KbdGroup } from "@haku/ui/components/kbd";
import {
  Ledger,
  LedgerActions,
  LedgerCell,
  LedgerHeader,
  LedgerRow,
} from "@haku/ui/components/ledger";
import { Logo } from "@haku/ui/components/logo";
import {
  PageHeader,
  PageHeaderActions,
  PageHeaderDescription,
  PageHeaderRow,
  PageHeaderTitle,
} from "@haku/ui/components/page-header";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haku/ui/components/select";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@haku/ui/components/sidebar";
import { Toaster } from "@haku/ui/components/sonner";
import { Status } from "@haku/ui/components/status";
import { StatusGlyph, type StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Switch } from "@haku/ui/components/switch";
import { Text } from "@haku/ui/components/text";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Fragment, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { PrototypeSwitcher, type PrototypeVariant } from "../../prototype/variant-switcher";
import { AsciiBackground } from "../../site/ascii-background";

// ---------------------------------------------------------------------------
// Route and search params
// ---------------------------------------------------------------------------

type VariantKey = "A" | "M";
type MailAccountStep = "setup" | "sign-in" | "account";

const VARIANTS: readonly PrototypeVariant[] = [
  { key: "A", name: "Console" },
  { key: "M", name: "Mail account page" },
];

interface PrototypeSearch {
  variant: VariantKey;
  /** Organization slug: `northwind` has three mail servers, `acme` has one. */
  org?: string | undefined;
  /** Variant M only: which screen of the Mail Account page to open on. */
  step?: MailAccountStep | undefined;
  /** Variant M only: `off` shows the page of an Instance that does not allow self-deletion. */
  selfDelete?: "off" | undefined;
}

export const Route = createFileRoute("/prototype/polish-opus")({
  validateSearch: (search: Record<string, unknown>): PrototypeSearch => {
    const variant = String(search.variant ?? "A").toUpperCase() === "M" ? "M" : "A";
    const org = typeof search.org === "string" ? search.org : undefined;
    const step =
      search.step === "setup" || search.step === "sign-in" || search.step === "account"
        ? search.step
        : undefined;
    const selfDelete = search.selfDelete === "off" ? "off" : undefined;
    return { variant, org, step, selfDelete };
  },
  component: ResourcePagesPrototype,
});

// ---------------------------------------------------------------------------
// Fake data (in memory only)
// ---------------------------------------------------------------------------

const EDGE_HOST = "mail.haku.example";
const CONSOLE_ORIGIN = "https://console.haku.example";

type RecordCheckResult = "passes" | "missing" | "mismatched" | "unknown";

interface RecordData {
  kind: "ownership" | "mx" | "dkim";
  type: "TXT" | "MX";
  name: string;
  expected: string;
  found: string | null;
  result: RecordCheckResult;
}

interface DomainData {
  name: string;
  pending: boolean;
  checkedAt: string;
  records: RecordData[];
}

interface MailAccountData {
  address: string;
  usedMb: number;
  /** `null` uses the Instance's default Storage Quota. */
  quotaMb: number | null;
  lastSignIn: string;
}

/** One Instance. The console never says the word: it names each by its Primary Domain. */
interface InstanceData {
  id: string;
  slug: string;
  primaryDomain: string;
  quotaGb: number;
  usedGb: number;
  defaultQuotaMb: number;
  billingManaged: boolean;
  allowSelfDelete: boolean;
  domains: DomainData[];
  accounts: MailAccountData[];
}

interface OrgData {
  id: string;
  slug: string;
  name: string;
  instances: InstanceData[];
}

const DKIM_VALUE = "v=DKIM1; k=ed25519; p=MCowBQYDK2VwAyEAv8m7L2pQ9xK4hW1nR6tY3uC0fB5jD8eA2sG9vX1zK=";

function makeRecords(
  domain: string,
  token: string,
  results: { ownership: RecordCheckResult; mx: RecordCheckResult; dkim?: RecordCheckResult },
  foundMx = "10 mx.legacy-provider.net",
): RecordData[] {
  const ownership = `haku-verification=${token}`;
  const mx = `10 ${EDGE_HOST}`;
  const records: RecordData[] = [
    {
      kind: "ownership",
      type: "TXT",
      name: `_haku.${domain}`,
      expected: ownership,
      found: results.ownership === "passes" ? ownership : null,
      result: results.ownership,
    },
    {
      kind: "mx",
      type: "MX",
      name: domain,
      expected: mx,
      found: results.mx === "passes" ? mx : results.mx === "mismatched" ? foundMx : null,
      result: results.mx,
    },
  ];
  if (results.dkim) {
    records.push({
      kind: "dkim",
      type: "TXT",
      name: `haku1._domainkey.${domain}`,
      expected: DKIM_VALUE,
      found: results.dkim === "passes" ? DKIM_VALUE : null,
      result: results.dkim,
    });
  }
  return records;
}

function verifiedDomain(name: string, token: string, checkedAt: string): DomainData {
  return {
    name,
    pending: false,
    checkedAt,
    records: makeRecords(name, token, { ownership: "passes", mx: "passes", dkim: "passes" }),
  };
}

function pendingDomain(name: string): DomainData {
  return {
    name,
    pending: true,
    checkedAt: "just now",
    records: makeRecords(name, generateToken(), { ownership: "missing", mx: "missing" }),
  };
}

function account(
  address: string,
  usedMb: number,
  lastSignIn: string,
  quotaMb: number | null = null,
): MailAccountData {
  return { address, usedMb, quotaMb, lastSignIn };
}

const INITIAL_ORGS: OrgData[] = [
  {
    id: "org-northwind",
    slug: "northwind",
    name: "Northwind Labs",
    instances: [
      {
        id: "in-northwind-io",
        slug: "northwind-io",
        primaryDomain: "northwind.io",
        quotaGb: 20,
        usedGb: 4.8,
        defaultQuotaMb: 2048,
        billingManaged: false,
        allowSelfDelete: false,
        domains: [
          verifiedDomain("northwind.io", "nw_7f3a91c04e2b8d55", "12 minutes ago"),
          verifiedDomain("northwind.dev", "nwd_2a1b80f3c94e7d12", "18 minutes ago"),
          {
            name: "mail.northwind.io",
            pending: false,
            checkedAt: "4 minutes ago",
            records: makeRecords("mail.northwind.io", "nwm_9e0c44b217a1d6f8", {
              ownership: "passes",
              mx: "mismatched",
              dkim: "unknown",
            }),
          },
        ],
        accounts: [
          account("ada@northwind.io", 1420, "6 minutes ago", 2048),
          account("billing@northwind.io", 610, "yesterday"),
          account("bruno@northwind.io", 890, "2 hours ago"),
          account("deploy@northwind.dev", 320, "5 hours ago"),
          account("hana@northwind.io", 0, "never"),
          account("ops@northwind.dev", 1150, "18 minutes ago", 4096),
          account("support@mail.northwind.io", 1880, "3 days ago"),
        ],
      },
      {
        id: "in-studio-example",
        slug: "studio-example",
        primaryDomain: "studio.example",
        quotaGb: 10,
        usedGb: 1.9,
        defaultQuotaMb: 2048,
        billingManaged: true,
        allowSelfDelete: true,
        domains: [verifiedDomain("studio.example", "st_4d8f20a1b7c93e61", "1 hour ago")],
        accounts: [
          account("chloe@studio.example", 780, "14 minutes ago"),
          account("hello@studio.example", 540, "1 hour ago"),
          account("invoices@studio.example", 190, "4 days ago"),
          account("press@studio.example", 390, "2 days ago", 1024),
        ],
      },
      {
        id: "in-launch-lab-dev",
        slug: "launch-lab-dev",
        primaryDomain: "launch-lab.dev",
        quotaGb: 5,
        usedGb: 0,
        defaultQuotaMb: 1024,
        billingManaged: false,
        allowSelfDelete: false,
        domains: [
          {
            name: "launch-lab.dev",
            pending: true,
            checkedAt: "3 minutes ago",
            records: makeRecords(
              "launch-lab.dev",
              "ll_c31e9a4f8b2d0761",
              { ownership: "missing", mx: "mismatched" },
              "10 park-mx.registrar.example",
            ),
          },
        ],
        accounts: [],
      },
    ],
  },
  {
    id: "org-acme",
    slug: "acme",
    name: "Acme Corp",
    instances: [
      {
        id: "in-acme-com",
        slug: "acme-com",
        primaryDomain: "acme.com",
        quotaGb: 10,
        usedGb: 2.3,
        defaultQuotaMb: 2048,
        billingManaged: false,
        allowSelfDelete: false,
        domains: [verifiedDomain("acme.com", "ac_5b2d71e8f9a40c33", "25 minutes ago")],
        accounts: [
          account("founder@acme.com", 1120, "11 minutes ago", 4096),
          account("hello@acme.com", 640, "45 minutes ago"),
          account("legal@acme.com", 120, "never", 1024),
          account("sales@acme.com", 420, "yesterday"),
        ],
      },
    ],
  },
];

const SIGNED_IN_USER = "ada@northwind.io";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function cleanDomain(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "");
}

function formatMb(mb: number): string {
  if (mb < 1024) return `${mb} MB`;
  const gb = mb / 1024;
  return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
}

function generatePassword(): string {
  const words = ["cedar", "flint", "harbor", "lumen", "quartz", "sable", "thistle", "verve"];
  const pick = () => words[Math.floor(Math.random() * words.length)];
  return `${pick()}-${pick()}-${Math.floor(1000 + Math.random() * 9000)}-${pick()}`;
}

function generateToken(): string {
  return Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 10);
}

function setupLinkUrl(): string {
  return `${CONSOLE_ORIGIN}/mail-account/setup/${generateToken()}`;
}

const RECORD_PURPOSE: Record<RecordData["kind"], string> = {
  ownership: "Ownership",
  mx: "Incoming mail",
  dkim: "Signing",
};

const RESULT_STATE: Record<RecordCheckResult, StatusState> = {
  passes: "success",
  missing: "error",
  mismatched: "warning",
  unknown: "neutral",
};

const RESULT_WORD: Record<RecordCheckResult, string> = {
  passes: "Passes",
  missing: "Missing",
  mismatched: "Mismatched",
  unknown: "Unknown",
};

/** The one-word status of a Domain, as its list shows it. */
function domainStatus(domain: DomainData): { state: StatusState; label: string } {
  if (domain.pending) return { state: "warning", label: "Pending" };
  if (domain.records.some((r) => r.result === "missing")) return { state: "error", label: "Missing records" };
  if (domain.records.some((r) => r.result === "mismatched")) return { state: "warning", label: "MX not set" };
  if (domain.records.some((r) => r.result === "unknown")) return { state: "neutral", label: "Check failed" };
  return { state: "success", label: "Verified" };
}

/** A mail server needs attention when any of its Domains is not plainly verified. */
function needsAttention(instance: InstanceData): boolean {
  return instance.domains.some((d) => domainStatus(d).state !== "success");
}

function admittedDomains(instance: InstanceData): DomainData[] {
  return instance.domains.filter((d) => !d.pending);
}

// ---------------------------------------------------------------------------
// Console state
// ---------------------------------------------------------------------------

type Section = "accounts" | "domains" | "settings";

type View =
  | { kind: "overview" }
  | { kind: Section; instanceId: string }
  | { kind: "domain"; instanceId: string; domain: string };

type DialogState =
  | null
  | { kind: "add-domain"; instanceId: string | null }
  | { kind: "create-org" }
  | { kind: "create-account"; instanceId: string }
  | { kind: "reset-password"; instanceId: string; address: string }
  | { kind: "setup-link"; instanceId: string; address: string }
  | { kind: "quota"; instanceId: string; address: string }
  | { kind: "delete-account"; instanceId: string; address: string }
  | { kind: "delete-domain"; instanceId: string; domain: string }
  | { kind: "delete-instance"; instanceId: string }
  | {
      kind: "shown-once";
      title: string;
      address: string;
      password: string | null;
      setupLink: string | null;
      emailedTo: string | null;
    };

interface ConsoleCtx {
  orgs: OrgData[];
  org: OrgData;
  view: View;
  instance: InstanceData | null;
  /** True when the Organization has exactly one mail server: the hierarchy collapses. */
  single: boolean;
  checking: string | null;
  go: (view: View) => void;
  selectOrg: (slug: string) => void;
  open: (dialog: DialogState) => void;
  openCommand: () => void;
  checkDomain: (instanceId: string, domain: string, publishedNow: boolean) => void;
  updateInstance: (instanceId: string, patch: (instance: InstanceData) => InstanceData) => void;
  addInstance: (instance: InstanceData) => void;
  createOrg: (name: string) => void;
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/** A settings block: heading and one line of context on the left, controls on the right. */
function SettingsGroup({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-4 border-t border-border pt-8 md:grid-cols-rail md:gap-8">
      <div className="flex flex-col gap-1">
        <Text variant="heading" level={2} size="xs">
          {title}
        </Text>
        {hint && (
          <Text variant="caption" render={<p />}>
            {hint}
          </Text>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-4">{children}</div>
    </section>
  );
}

/** A "nothing here yet" state: the animated ASCII field and one primary action. */
function FirstRunEmpty({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Empty className="relative isolate min-h-96 overflow-hidden border border-border">
      <AsciiBackground />
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>{children}</EmptyContent>
    </Empty>
  );
}

/** Makes a clickable ledger row reachable and usable by keyboard. */
function rowProps(index: number, focused: number, setFocused: (i: number) => void, onOpen: () => void) {
  return {
    tabIndex: 0,
    selected: index === focused,
    onFocus: () => setFocused(index),
    onClick: onOpen,
    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onOpen();
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const sibling =
          e.key === "ArrowDown"
            ? e.currentTarget.nextElementSibling
            : e.currentTarget.previousElementSibling;
        if (sibling instanceof HTMLElement && sibling.dataset.slot === "ledger-row") sibling.focus();
      }
    },
  };
}

function Headers({ labels }: { labels: string[] }) {
  return (
    <LedgerHeader>
      {labels.map((label, i) =>
        label ? <span key={label}>{label}</span> : <span key={`blank-${i}`} />,
      )}
    </LedgerHeader>
  );
}

function StorageCell({ used, max, label }: { used: number; max: number; label: string }) {
  const nearlyFull = used / max > 0.85;
  return (
    <div className="flex flex-col gap-1">
      <Text variant="caption" tone={nearlyFull ? "warning" : "muted"} numeric>
        {formatMb(used)} of {formatMb(max)}
      </Text>
      <ProgressBar
        label={label}
        hideLabel
        value={used}
        max={max}
        color={nearlyFull ? "var(--warning)" : "var(--foreground)"}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function OverviewScreen({ ctx }: { ctx: ConsoleCtx }) {
  const [focused, setFocused] = useState(-1);
  const addDomain = () => ctx.open({ kind: "add-domain", instanceId: null });

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <PageHeaderTitle>{ctx.org.name}</PageHeaderTitle>
          {ctx.org.instances.length > 0 && (
            <PageHeaderActions>
              <Button onClick={addDomain}>Add a domain</Button>
            </PageHeaderActions>
          )}
        </PageHeaderRow>
      </PageHeader>

      {ctx.org.instances.length === 0 ? (
        <FirstRunEmpty
          title="Add your first domain"
          description="Mail accounts get their addresses from a domain you own."
        >
          <Button onClick={addDomain}>Add a domain</Button>
        </FirstRunEmpty>
      ) : (
        <Ledger columns="minmax(0,1fr) 9rem 8rem 11rem" minWidth="40rem">
          <Headers labels={["Domain", "Status", "Mail accounts", "Storage"]} />
          {ctx.org.instances.map((inst, i) => {
            const primary = inst.domains.find((d) => d.name === inst.primaryDomain);
            const status = primary?.pending
              ? { state: "warning" as const, label: "Pending" }
              : needsAttention(inst)
                ? { state: "warning" as const, label: "Needs attention" }
                : { state: "success" as const, label: "Ready" };
            const others = inst.domains.length - 1;
            return (
              <LedgerRow
                key={inst.id}
                {...rowProps(i, focused, setFocused, () =>
                  primary?.pending
                    ? ctx.go({ kind: "domain", instanceId: inst.id, domain: primary.name })
                    : ctx.go({ kind: "accounts", instanceId: inst.id }),
                )}
              >
                <LedgerCell>
                  <Text render={<span />} tone="foreground">
                    {inst.primaryDomain}
                  </Text>
                  {others > 0 && (
                    <Text render={<span />} variant="caption">
                      {" "}
                      and {others} more
                    </Text>
                  )}
                </LedgerCell>
                <LedgerCell>
                  <StatusMark state={status.state}>{status.label}</StatusMark>
                </LedgerCell>
                <Text render={<LedgerCell />} tone="muted" numeric>
                  {inst.accounts.length}
                </Text>
                <LedgerCell>
                  <StorageCell
                    used={inst.usedGb * 1024}
                    max={inst.quotaGb * 1024}
                    label={`Storage for ${inst.primaryDomain}`}
                  />
                </LedgerCell>
              </LedgerRow>
            );
          })}
        </Ledger>
      )}
    </div>
  );
}

function MailAccountsScreen({ ctx, instance }: { ctx: ConsoleCtx; instance: InstanceData }) {
  const [prefix, setPrefix] = useState("");
  const [domainFilter, setDomainFilter] = useState("all");
  const [focused, setFocused] = useState(-1);

  useEffect(() => {
    setPrefix("");
    setDomainFilter("all");
  }, [instance.id]);

  const admitted = admittedDomains(instance);
  const query = prefix.trim().toLowerCase();
  const rows = instance.accounts.filter(
    (a) =>
      (query === "" || a.address.startsWith(query)) &&
      (domainFilter === "all" || a.address.endsWith(`@${domainFilter}`)),
  );
  const create = () => ctx.open({ kind: "create-account", instanceId: instance.id });
  const hasAccounts = instance.accounts.length > 0;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <PageHeaderTitle>Mail accounts</PageHeaderTitle>
          {hasAccounts && (
            <PageHeaderActions>
              <Button onClick={create}>Create mail account</Button>
            </PageHeaderActions>
          )}
        </PageHeaderRow>
      </PageHeader>

      {!hasAccounts ? (
        admitted.length === 0 ? (
          <FirstRunEmpty
            title={`Verify ${instance.primaryDomain} first`}
            description="Mail accounts can be created once its ownership record passes."
          >
            <Button
              onClick={() =>
                ctx.go({ kind: "domain", instanceId: instance.id, domain: instance.primaryDomain })
              }
            >
              Show required records
            </Button>
          </FirstRunEmpty>
        ) : (
          <FirstRunEmpty
            title="No mail accounts yet"
            description={`Create the first address at ${admitted[0]?.name}.`}
          >
            <Button onClick={create}>Create mail account</Button>
          </FirstRunEmpty>
        )
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="Search by address"
              aria-label="Search by address"
              className="min-w-48 flex-1"
            />
            {admitted.length > 1 && (
              <Select value={domainFilter} onValueChange={(v) => setDomainFilter(v ?? "all")}>
                <SelectTrigger className="w-56" aria-label="Domain">
                  <SelectValue>
                    {(v: string) => (v === "all" ? "All domains" : v)}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All domains</SelectItem>
                  {admitted.map((d) => (
                    <SelectItem key={d.name} value={d.name}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {rows.length === 0 ? (
            <Empty className="border border-dashed border-border">
              <EmptyHeader>
                <EmptyTitle>No matches</EmptyTitle>
                <EmptyDescription>No address starts with “{prefix.trim()}”.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  variant="outline"
                  onClick={() => {
                    setPrefix("");
                    setDomainFilter("all");
                  }}
                >
                  Clear search
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <Ledger columns="minmax(0,1fr) 11rem 9rem 2rem" minWidth="38rem">
              <Headers labels={["Address", "Storage", "Last sign-in", ""]} />
              {rows.map((acc, i) => (
                <LedgerRow
                  key={acc.address}
                  tabIndex={-1}
                  selected={i === focused}
                  onFocus={() => setFocused(i)}
                >
                  <Text render={<LedgerCell />} tone="foreground">
                    {acc.address}
                  </Text>
                  <LedgerCell>
                    <StorageCell
                      used={acc.usedMb}
                      max={acc.quotaMb ?? instance.defaultQuotaMb}
                      label={`Storage for ${acc.address}`}
                    />
                  </LedgerCell>
                  <Text render={<LedgerCell />} tone="muted">
                    {acc.lastSignIn === "never" ? "Never" : acc.lastSignIn}
                  </Text>
                  <LedgerActions>
                    <AccountMenu ctx={ctx} instanceId={instance.id} address={acc.address} />
                  </LedgerActions>
                </LedgerRow>
              ))}
            </Ledger>
          )}
        </div>
      )}
    </div>
  );
}

function AccountMenu({
  ctx,
  instanceId,
  address,
}: {
  ctx: ConsoleCtx;
  instanceId: string;
  address: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="outline" size="icon-sm" aria-label={`Actions for ${address}`} />}
      >
        <Glyph name="more-vertical" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => ctx.open({ kind: "setup-link", instanceId, address })}>
            Create setup link
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => ctx.open({ kind: "reset-password", instanceId, address })}
          >
            Reset password
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => ctx.open({ kind: "quota", instanceId, address })}>
            Change storage quota
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => ctx.open({ kind: "delete-account", instanceId, address })}
        >
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DomainsScreen({ ctx, instance }: { ctx: ConsoleCtx; instance: InstanceData }) {
  const [focused, setFocused] = useState(-1);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <PageHeaderTitle>Domains</PageHeaderTitle>
          <PageHeaderActions>
            <Button
              variant="outline"
              onClick={() => ctx.open({ kind: "add-domain", instanceId: instance.id })}
            >
              Add a domain
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      <Ledger columns="minmax(0,1fr) 10rem 8rem" minWidth="32rem">
        <Headers labels={["Domain", "Status", "Mail accounts"]} />
        {instance.domains.map((dom, i) => {
          const st = domainStatus(dom);
          const count = instance.accounts.filter((a) => a.address.endsWith(`@${dom.name}`)).length;
          return (
            <LedgerRow
              key={dom.name}
              {...rowProps(i, focused, setFocused, () =>
                ctx.go({ kind: "domain", instanceId: instance.id, domain: dom.name }),
              )}
            >
              <LedgerCell>
                <Text render={<span />} tone="foreground">
                  {dom.name}
                </Text>
                {dom.name === instance.primaryDomain && instance.domains.length > 1 && (
                  <Text render={<span />} variant="caption">
                    {"  "}primary
                  </Text>
                )}
              </LedgerCell>
              <LedgerCell>
                <StatusMark state={st.state}>{st.label}</StatusMark>
              </LedgerCell>
              <Text render={<LedgerCell />} tone="muted" numeric>
                {dom.pending ? "–" : count}
              </Text>
            </LedgerRow>
          );
        })}
      </Ledger>
    </div>
  );
}

function DomainScreen({
  ctx,
  instance,
  domain,
}: {
  ctx: ConsoleCtx;
  instance: InstanceData;
  domain: DomainData;
}) {
  const checking = ctx.checking === domain.name;

  // Record Checks run when the page opens.
  useEffect(() => {
    ctx.checkDomain(instance.id, domain.name, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance.id, domain.name]);

  const onlyDomain = instance.domains.length === 1;
  const accountsHere = instance.accounts.filter((a) => a.address.endsWith(`@${domain.name}`)).length;
  const blocked =
    accountsHere > 0
      ? `Delete its ${accountsHere} mail ${accountsHere === 1 ? "account" : "accounts"} first.`
      : domain.name === instance.primaryDomain && !onlyDomain
        ? "Make another domain primary in Settings first."
        : null;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink
                render={
                  <button
                    type="button"
                    onClick={() => ctx.go({ kind: "domains", instanceId: instance.id })}
                  >
                    <Text render={<span />}>Domains</Text>
                  </button>
                }
              />
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{domain.name}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <PageHeader>
          <PageHeaderRow>
            <div>
              <PageHeaderTitle>{domain.name}</PageHeaderTitle>
              <PageHeaderDescription>
                {domain.pending
                  ? "Publish these records at your DNS provider, then check again."
                  : `Checked ${domain.checkedAt}.`}
              </PageHeaderDescription>
            </div>
            <PageHeaderActions>
              {domain.pending && <Status state="warning">Pending domain</Status>}
              <Button
                variant="outline"
                disabled={checking}
                onClick={() => ctx.checkDomain(instance.id, domain.name, true)}
              >
                {checking ? "Checking…" : "Check now"}
              </Button>
            </PageHeaderActions>
          </PageHeaderRow>
        </PageHeader>
      </div>

      <section className="flex flex-col gap-3" aria-label="Required records">
        <div className="h-px">
          {checking && <ProgressBar label="Checking records" hideLabel value={null} color="var(--foreground)" />}
        </div>
        <Card className="gap-0 py-0">
          {domain.records.map((rec) => (
            <div
              key={rec.kind}
              className="flex flex-col gap-3 border-b border-border px-4 py-4 last:border-b-0"
            >
              <div className="flex items-center gap-3">
                <Text variant="code">{rec.type}</Text>
                <Text size="sm" tone="foreground">
                  {RECORD_PURPOSE[rec.kind]}
                </Text>
                <StatusMark state={checking ? "loading" : RESULT_STATE[rec.result]} className="ml-auto">
                  {checking ? "Checking" : RESULT_WORD[rec.result]}
                </StatusMark>
              </div>
              <div className="grid gap-3 sm:grid-cols-split">
                <CopyField label="Name" value={rec.name} />
                <CopyField label="Value" value={rec.expected} />
              </div>
              {!checking && rec.result === "mismatched" && rec.found && (
                <Text variant="caption" tone="warning" render={<p />}>
                  {`Found ${rec.found}. Mail won’t arrive until MX points to ${EDGE_HOST}${domain.pending ? "." : "; mail accounts can still be created."}`}
                </Text>
              )}
              {!checking && rec.result === "unknown" && (
                <Text variant="caption" render={<p />}>
                  The lookup failed. Check again in a moment.
                </Text>
              )}
            </div>
          ))}
        </Card>
      </section>

      <SettingsGroup
        title="Delete domain"
        hint={
          onlyDomain
            ? `This is the only domain here, so ${domain.name} and everything in it goes too.`
            : undefined
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Text variant="caption" tone="warning">
            {blocked}
          </Text>
          <Button
            variant="destructive"
            disabled={blocked !== null}
            onClick={() =>
              ctx.open(
                onlyDomain
                  ? { kind: "delete-instance", instanceId: instance.id }
                  : { kind: "delete-domain", instanceId: instance.id, domain: domain.name },
              )
            }
          >
            Delete {domain.name}
          </Button>
        </div>
      </SettingsGroup>
    </div>
  );
}

function SettingsScreen({ ctx, instance }: { ctx: ConsoleCtx; instance: InstanceData }) {
  const [slug, setSlug] = useState(instance.slug);
  const [quotaGb, setQuotaGb] = useState(String(instance.quotaGb));
  const [defaultMb, setDefaultMb] = useState(String(instance.defaultQuotaMb));

  useEffect(() => {
    setSlug(instance.slug);
    setQuotaGb(String(instance.quotaGb));
    setDefaultMb(String(instance.defaultQuotaMb));
  }, [instance.id, instance.slug, instance.quotaGb, instance.defaultQuotaMb]);

  const slugDirty = slug !== instance.slug;
  const quotaDirty =
    quotaGb !== String(instance.quotaGb) || defaultMb !== String(instance.defaultQuotaMb);
  const admitted = admittedDomains(instance);
  const update = (patch: Partial<InstanceData>, message: string) => {
    ctx.updateInstance(instance.id, (inst) => ({ ...inst, ...patch }));
    toast.success(message);
  };

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <PageHeaderTitle>Settings</PageHeaderTitle>
        </PageHeaderRow>
      </PageHeader>

      <SettingsGroup title="Address" hint="Used in console links, the API and the CLI.">
        <Field>
          <FieldLabel htmlFor="settings-slug">Slug</FieldLabel>
          <Input
            id="settings-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
          />
          <FieldDescription>
            {slugDirty
              ? `Links, scripts and CLI commands that use ${instance.slug} will stop working.`
              : `/${ctx.org.slug}/${instance.slug}/mail-accounts`}
          </FieldDescription>
        </Field>
        <div>
          <Button
            variant="outline"
            disabled={!slugDirty || slug.length === 0}
            onClick={() => update({ slug }, "Slug changed")}
          >
            Save
          </Button>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Storage"
        hint={
          instance.billingManaged
            ? "The total is set by your Haku Cloud plan."
            : `${instance.usedGb.toFixed(1)} GB used.`
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="settings-quota">Total (GB)</FieldLabel>
            <Input
              id="settings-quota"
              inputMode="numeric"
              value={quotaGb}
              disabled={instance.billingManaged}
              onChange={(e) => setQuotaGb(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="settings-default">Each mail account (MB)</FieldLabel>
            <Input
              id="settings-default"
              inputMode="numeric"
              value={defaultMb}
              onChange={(e) => setDefaultMb(e.target.value)}
            />
            <FieldDescription>Unless set on the mail account.</FieldDescription>
          </Field>
        </div>
        <div>
          <Button
            variant="outline"
            disabled={!quotaDirty}
            onClick={() => {
              const gb = Number.parseFloat(quotaGb);
              const mb = Number.parseInt(defaultMb, 10);
              if (!Number.isFinite(gb) || gb < 1) {
                toast.error("The total must be at least 1 GB.");
                return;
              }
              if (!Number.isFinite(mb) || mb < 64) {
                toast.error("Each mail account needs at least 64 MB.");
                return;
              }
              update({ quotaGb: gb, defaultQuotaMb: mb }, "Storage saved");
            }}
          >
            Save
          </Button>
        </div>
      </SettingsGroup>

      {admitted.length > 1 && (
        <SettingsGroup title="Primary domain" hint="Names these mail accounts in the console.">
          <Select
            value={instance.primaryDomain}
            onValueChange={(v) => v && update({ primaryDomain: v }, `${v} is now primary`)}
          >
            <SelectTrigger className="w-full sm:w-72" aria-label="Primary domain">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {admitted.map((d) => (
                <SelectItem key={d.name} value={d.name}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsGroup>
      )}

      <SettingsGroup title="Mail account page">
        <div className="flex items-center justify-between gap-6">
          <Field>
            <FieldLabel htmlFor="settings-self-delete">
              People can delete their own mail account
            </FieldLabel>
            <FieldDescription>Leave off to keep mailboxes after someone leaves.</FieldDescription>
          </Field>
          <Switch
            id="settings-self-delete"
            checked={instance.allowSelfDelete}
            onCheckedChange={(checked) =>
              update({ allowSelfDelete: checked }, checked ? "Self-deletion on" : "Self-deletion off")
            }
          />
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Delete"
        hint="Deletes every domain, mail account and message here."
      >
        <div>
          <Button
            variant="destructive"
            onClick={() => ctx.open({ kind: "delete-instance", instanceId: instance.id })}
          >
            Delete {instance.primaryDomain}
          </Button>
        </div>
      </SettingsGroup>
    </div>
  );
}

function ActiveScreen({ ctx }: { ctx: ConsoleCtx }) {
  const { view, instance } = ctx;
  if (view.kind === "overview" || !instance) return <OverviewScreen ctx={ctx} />;
  if (view.kind === "domains") return <DomainsScreen ctx={ctx} instance={instance} />;
  if (view.kind === "settings") return <SettingsScreen ctx={ctx} instance={instance} />;
  if (view.kind === "domain") {
    const domain = instance.domains.find((d) => d.name === view.domain);
    if (domain) return <DomainScreen ctx={ctx} instance={instance} domain={domain} />;
    return <DomainsScreen ctx={ctx} instance={instance} />;
  }
  return <MailAccountsScreen ctx={ctx} instance={instance} />;
}

// ---------------------------------------------------------------------------
// Variant A: the console with one collapsible sidebar item per mail server
// ---------------------------------------------------------------------------

function OrgSwitcher({ ctx }: { ctx: ConsoleCtx }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matches = ctx.orgs.filter((o) => o.name.toLowerCase().includes(q) || o.slug.includes(q));

  return (
    <DropdownMenu onOpenChange={(open) => !open && setQuery("")}>
      <DropdownMenuTrigger render={<SidebarMenuButton variant="outline" className="pl-3" />}>
        <Text render={<span className="min-w-0 flex-1 truncate" />} size="xs" tone="foreground">
          {ctx.org.name}
        </Text>
        <Glyph name="chevrons-vertical" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60">
        {ctx.orgs.length > 5 && (
          <div className="border-b border-border p-2">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find organization"
              aria-label="Find organization"
              onKeyDown={(e) => e.stopPropagation()}
            />
          </div>
        )}
        <DropdownMenuGroup>
          {matches.map((o) => (
            <DropdownMenuItem key={o.id} onClick={() => ctx.selectOrg(o.slug)}>
              <span className="flex-1 truncate">{o.name}</span>
              {o.id === ctx.org.id && <Glyph name="check" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => ctx.open({ kind: "create-org" })}>
          Create organization
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A sidebar entry that also closes the mobile drawer once it has navigated. */
function NavButton({
  active,
  onSelect,
  children,
}: {
  active: boolean;
  onSelect: () => void;
  children: React.ReactNode;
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
      {children}
    </SidebarMenuButton>
  );
}

function NavSubButton({
  active,
  onSelect,
  children,
}: {
  active: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuSubButton
      isActive={active}
      render={
        <button
          type="button"
          className="w-full"
          onClick={() => {
            onSelect();
            setOpenMobile(false);
          }}
        >
          {children}
        </button>
      }
    />
  );
}

const SECTIONS: { key: Section; label: string; icon: "mail" | "globe" | "settings" }[] = [
  { key: "accounts", label: "Mail accounts", icon: "mail" },
  { key: "domains", label: "Domains", icon: "globe" },
  { key: "settings", label: "Settings", icon: "settings" },
];

function sectionOf(view: View): Section | null {
  if (view.kind === "overview") return null;
  return view.kind === "domain" ? "domains" : view.kind;
}

function ConsoleShell({ ctx }: { ctx: ConsoleCtx }) {
  const currentId = ctx.view.kind === "overview" ? null : ctx.view.instanceId;
  const currentSection = sectionOf(ctx.view);
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});


  return (
    <Text render={<SidebarProvider className="min-h-screen" />} size="sm">
      <Sidebar>
        <SidebarHeader className="gap-4 p-4">
          <div className="flex items-center gap-2 px-1">
            <Logo className="size-4" />
            <Text variant="heading" level={2} size="xs">
              HAKU.
            </Text>
          </div>
          <OrgSwitcher ctx={ctx} />
        </SidebarHeader>

        <SidebarContent className="px-2">
          <SidebarGroup className="gap-1">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={ctx.openCommand}>
                  <Glyph name="search" />
                  <span className="flex-1">Search</span>
                  <KbdGroup>
                    <Kbd>⌘</Kbd>
                    <Kbd>K</Kbd>
                  </KbdGroup>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>

          <SidebarGroup>
            {ctx.single && ctx.instance ? (
              // One mail server: no hierarchy, just its three sections.
              <SidebarMenu>
                {SECTIONS.map((s) => (
                  <SidebarMenuItem key={s.key}>
                    <NavButton
                      active={currentSection === s.key}
                      onSelect={() => ctx.go({ kind: s.key, instanceId: ctx.instance!.id })}
                    >
                      <Glyph name={s.icon} />
                      <span>{s.label}</span>
                    </NavButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            ) : (
              <SidebarMenu className="gap-1">
                <SidebarMenuItem>
                  <NavButton
                    active={ctx.view.kind === "overview"}
                    onSelect={() => ctx.go({ kind: "overview" })}
                  >
                    <Glyph name="grid" />
                    <span>Overview</span>
                  </NavButton>
                </SidebarMenuItem>
                {ctx.org.instances.map((inst) => {
                  const isCurrent = inst.id === currentId;
                  return (
                    <Collapsible
                      key={inst.id}
                      open={openIds[inst.id] ?? isCurrent}
                      onOpenChange={(next) => setOpenIds((prev) => ({ ...prev, [inst.id]: next }))}
                      render={<SidebarMenuItem />}
                    >
                      <CollapsibleTrigger className="h-8 w-full px-2 hover:bg-sidebar-accent">
                        <Text
                          render={<span className="min-w-0 flex-1 truncate text-left" />}
                          size="xs"
                          tone={isCurrent ? "foreground" : "muted"}
                        >
                          {inst.primaryDomain}
                        </Text>
                        {needsAttention(inst) && (
                          <StatusGlyph state="warning" aria-label="Needs attention" />
                        )}
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <SidebarMenuSub>
                          {SECTIONS.map((s) => (
                            <SidebarMenuSubItem key={s.key}>
                              <NavSubButton
                                active={isCurrent && currentSection === s.key}
                                onSelect={() => ctx.go({ kind: s.key, instanceId: inst.id })}
                              >
                                <span>{s.label}</span>
                              </NavSubButton>
                            </SidebarMenuSubItem>
                          ))}
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </Collapsible>
                  );
                })}
              </SidebarMenu>
            )}
          </SidebarGroup>

          <SidebarGroup className="mt-auto">
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={() => ctx.open({ kind: "add-domain", instanceId: null })}>
                  <Glyph name="plus" />
                  <span>Add a domain</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="border-t border-sidebar-border p-4">
          <Text variant="caption" render={<span className="truncate px-1" />}>
            {SIGNED_IN_USER}
          </Text>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0">
        <div className="flex h-12 items-center border-b border-border px-4 md:hidden">
          <SidebarTrigger />
        </div>
        <div className="mx-auto flex w-full max-w-4xl flex-col px-4 py-6 pb-16 md:px-10 md:py-10">
          {!ctx.single && ctx.instance && ctx.view.kind !== "overview" && ctx.view.kind !== "domain" && (
            <Text variant="caption" render={<p className="mb-2" />}>
              {ctx.instance.primaryDomain}
            </Text>
          )}
          <ActiveScreen ctx={ctx} />
        </div>
      </SidebarInset>
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Console dialogs
// ---------------------------------------------------------------------------

function AddDomainDialog({
  ctx,
  instance,
  onClose,
}: {
  ctx: ConsoleCtx;
  /** `null` adds a domain with its own mail accounts and storage. */
  instance: InstanceData | null;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shared, setShared] = useState(instance !== null);
  const target = shared ? instance : null;

  const submit = () => {
    const name = cleanDomain(value);
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) {
      setError("Enter a domain such as example.org.");
      return;
    }
    if (ctx.orgs.some((o) => o.instances.some((i) => i.domains.some((d) => d.name === name)))) {
      setError(`${name} is already in use.`);
      return;
    }
    if (target) {
      ctx.updateInstance(target.id, (inst) => ({
        ...inst,
        domains: [...inst.domains, pendingDomain(name)],
      }));
      ctx.go({ kind: "domain", instanceId: target.id, domain: name });
    } else {
      const created: InstanceData = {
        id: `in-${generateToken()}`,
        slug: slugify(name),
        primaryDomain: name,
        quotaGb: 10,
        usedGb: 0,
        defaultQuotaMb: 2048,
        billingManaged: false,
        allowSelfDelete: false,
        domains: [pendingDomain(name)],
        accounts: [],
      };
      ctx.addInstance(created);
      ctx.go({ kind: "domain", instanceId: created.id, domain: name });
    }
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add a domain</DialogTitle>
        <DialogDescription>
          {target
            ? `Mail accounts at ${target.primaryDomain} can use it too, and share its storage.`
            : "It gets its own mail accounts and storage."}
        </DialogDescription>
      </DialogHeader>
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field>
          <FieldLabel htmlFor="add-domain">Domain</FieldLabel>
          <Input
            id="add-domain"
            value={value}
            aria-invalid={error !== null}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            placeholder="example.org"
          />
          {error && (
            <FieldDescription>
              <Text render={<span />} size="xs" tone="destructive">
                {error}
              </Text>
            </FieldDescription>
          )}
        </Field>
        {instance && (
          <Field orientation="horizontal">
            <Checkbox
              id="add-domain-shared"
              checked={shared}
              onCheckedChange={(c) => setShared(c === true)}
            />
            <FieldLabel htmlFor="add-domain-shared">Share with {instance.primaryDomain}</FieldLabel>
          </Field>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={value.trim() === ""}>
            Add domain
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

function CreateOrgDialog({ ctx, onClose }: { ctx: ConsoleCtx; onClose: () => void }) {
  const [name, setName] = useState("");
  return (
    <>
      <DialogHeader>
        <DialogTitle>Create organization</DialogTitle>
      </DialogHeader>
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          ctx.createOrg(name.trim());
          onClose();
        }}
      >
        <Field>
          <FieldLabel htmlFor="create-org-name">Name</FieldLabel>
          <Input
            id="create-org-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Wayfinder Co"
          />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={name.trim() === ""}>
            Create organization
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

function SetupLinkFields({
  enabled,
  onEnabledChange,
  email,
  onEmailChange,
  idPrefix,
}: {
  enabled: boolean;
  onEnabledChange: (on: boolean) => void;
  email: string;
  onEmailChange: (value: string) => void;
  idPrefix: string;
}) {
  return (
    <>
      <Field orientation="horizontal">
        <Checkbox
          id={`${idPrefix}-link`}
          checked={enabled}
          onCheckedChange={(c) => onEnabledChange(c === true)}
        />
        <FieldLabel htmlFor={`${idPrefix}-link`}>Also create a setup link</FieldLabel>
      </Field>
      {enabled && (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-email`}>Email the link to (optional)</FieldLabel>
          <Input
            id={`${idPrefix}-email`}
            type="email"
            value={email}
            onChange={(e) => onEmailChange(e.target.value)}
            placeholder="name@personal.example"
          />
          <FieldDescription>Lets them choose their own password. Not stored.</FieldDescription>
        </Field>
      )}
    </>
  );
}

function CreateAccountDialog({
  ctx,
  instance,
  onClose,
}: {
  ctx: ConsoleCtx;
  instance: InstanceData;
  onClose: () => void;
}) {
  const admitted = admittedDomains(instance);
  const [local, setLocal] = useState("");
  const [domain, setDomain] = useState(
    admitted.some((d) => d.name === instance.primaryDomain)
      ? instance.primaryDomain
      : (admitted[0]?.name ?? ""),
  );
  const [quota, setQuota] = useState("");
  const [withLink, setWithLink] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const part = local.trim().toLowerCase();
    if (!/^[a-z0-9._+-]+$/.test(part)) {
      setError("Use letters, digits and . _ + - only.");
      return;
    }
    const address = `${part}@${domain}`;
    if (instance.accounts.some((a) => a.address === address)) {
      setError(`${address} already exists.`);
      return;
    }
    const quotaMb = quota.trim() ? Number.parseInt(quota, 10) : null;
    if (quotaMb !== null && (!Number.isFinite(quotaMb) || quotaMb < 64)) {
      setError("The storage quota must be at least 64 MB.");
      return;
    }
    ctx.updateInstance(instance.id, (inst) => ({
      ...inst,
      accounts: [...inst.accounts, account(address, 0, "never", quotaMb)].sort((a, b) =>
        a.address.localeCompare(b.address),
      ),
    }));
    ctx.open({
      kind: "shown-once",
      title: `${address} is ready`,
      address,
      password: generatePassword(),
      setupLink: withLink ? setupLinkUrl() : null,
      emailedTo: withLink && email.trim() ? email.trim() : null,
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Create mail account</DialogTitle>
      </DialogHeader>
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="create-local">Address</FieldLabel>
            <div className="flex items-center gap-2">
              <Input
                id="create-local"
                value={local}
                aria-invalid={error !== null}
                onChange={(e) => {
                  setLocal(e.target.value);
                  setError(null);
                }}
                placeholder="name"
                className="min-w-0 flex-1"
              />
              <Text render={<span />} tone="muted">
                @
              </Text>
              {admitted.length > 1 ? (
                <Select value={domain} onValueChange={(v) => v && setDomain(v)}>
                  <SelectTrigger className="w-48" aria-label="Domain">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {admitted.map((d) => (
                      <SelectItem key={d.name} value={d.name}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Text render={<span />} tone="foreground">
                  {domain}
                </Text>
              )}
            </div>
            {error && (
              <FieldDescription>
                <Text render={<span />} size="xs" tone="destructive">
                  {error}
                </Text>
              </FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="create-quota">Storage quota (MB)</FieldLabel>
            <Input
              id="create-quota"
              inputMode="numeric"
              value={quota}
              onChange={(e) => setQuota(e.target.value)}
              placeholder={`${instance.defaultQuotaMb} (default)`}
            />
          </Field>
          <SetupLinkFields
            idPrefix="create"
            enabled={withLink}
            onEnabledChange={setWithLink}
            email={email}
            onEmailChange={setEmail}
          />
        </FieldGroup>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={local.trim() === ""}>
            Create mail account
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

function ResetPasswordDialog({
  ctx,
  address,
  onClose,
}: {
  ctx: ConsoleCtx;
  address: string;
  onClose: () => void;
}) {
  const [withLink, setWithLink] = useState(false);
  const [email, setEmail] = useState("");
  return (
    <>
      <DialogHeader>
        <DialogTitle>Reset password?</DialogTitle>
        <DialogDescription>
          {address} gets a new password, and mail apps using the old one stop working.
        </DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <SetupLinkFields
          idPrefix="reset"
          enabled={withLink}
          onEnabledChange={setWithLink}
          email={email}
          onEmailChange={setEmail}
        />
      </FieldGroup>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          onClick={() =>
            ctx.open({
              kind: "shown-once",
              title: "Password reset",
              address,
              password: generatePassword(),
              setupLink: withLink ? setupLinkUrl() : null,
              emailedTo: withLink && email.trim() ? email.trim() : null,
            })
          }
        >
          Reset password
        </Button>
      </DialogFooter>
    </>
  );
}

function SetupLinkDialog({
  ctx,
  address,
  onClose,
}: {
  ctx: ConsoleCtx;
  address: string;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  return (
    <>
      <DialogHeader>
        <DialogTitle>Create setup link</DialogTitle>
        <DialogDescription>
          Lets the person using {address} choose their own password. It works once, for 7 days,
          and replaces any earlier link.
        </DialogDescription>
      </DialogHeader>
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          ctx.open({
            kind: "shown-once",
            title: "Setup link created",
            address,
            password: null,
            setupLink: setupLinkUrl(),
            emailedTo: email.trim() || null,
          });
        }}
      >
        <Field>
          <FieldLabel htmlFor="link-email">Email it to (optional)</FieldLabel>
          <Input
            id="link-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@personal.example"
          />
          <FieldDescription>Used for this email only.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Create link</Button>
        </DialogFooter>
      </form>
    </>
  );
}

function QuotaDialog({
  ctx,
  instance,
  address,
  onClose,
}: {
  ctx: ConsoleCtx;
  instance: InstanceData;
  address: string;
  onClose: () => void;
}) {
  const current = instance.accounts.find((a) => a.address === address);
  const [value, setValue] = useState(current?.quotaMb == null ? "" : String(current.quotaMb));
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Storage quota</DialogTitle>
        <DialogDescription>
          For {address}. {current ? `${formatMb(current.usedMb)} used.` : ""}
        </DialogDescription>
      </DialogHeader>
      <form
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          const mb = value.trim() ? Number.parseInt(value, 10) : null;
          if (mb !== null && (!Number.isFinite(mb) || mb < 64)) {
            setError("Enter at least 64 MB, or leave it empty for the default.");
            return;
          }
          ctx.updateInstance(instance.id, (inst) => ({
            ...inst,
            accounts: inst.accounts.map((a) => (a.address === address ? { ...a, quotaMb: mb } : a)),
          }));
          toast.success("Storage quota saved");
          onClose();
        }}
      >
        <Field>
          <FieldLabel htmlFor="quota-mb">Storage quota (MB)</FieldLabel>
          <Input
            id="quota-mb"
            inputMode="numeric"
            value={value}
            aria-invalid={error !== null}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            placeholder={`${instance.defaultQuotaMb} (default)`}
          />
          <FieldDescription>
            {error ? (
              <Text render={<span />} size="xs" tone="destructive">
                {error}
              </Text>
            ) : (
              "Lowering it never deletes mail."
            )}
          </FieldDescription>
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save</Button>
        </DialogFooter>
      </form>
    </>
  );
}

/** Credentials shown once. Closes only through Done. */
function ShownOnceDialog({
  state,
  onDone,
}: {
  state: Extract<DialogState, { kind: "shown-once" }>;
  onDone: () => void;
}) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{state.title}</DialogTitle>
        <DialogDescription>
          {state.password ? "Copy the password now. It won’t be shown again." : "Copy the link now. It won’t be shown again."}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        {state.password && (
          <>
            <CopyField label="Address" value={state.address} />
            <CopyField label="Password" secret value={state.password} />
          </>
        )}
        {state.setupLink && (
          <Field>
            <CopyField label="Setup link" value={state.setupLink} />
            <FieldDescription>
              {state.emailedTo ? `Also emailed to ${state.emailedTo}. ` : ""}Works once, for 7 days.
            </FieldDescription>
          </Field>
        )}
        {state.password && (
          <Field>
            <CopyField label="Server" value={EDGE_HOST} />
            <FieldDescription>IMAP 993, SMTP 465 or 587.</FieldDescription>
          </Field>
        )}
      </div>
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </>
  );
}

function ConsoleDialogs({
  ctx,
  dialog,
  close,
  confirmDelete,
}: {
  ctx: ConsoleCtx;
  dialog: DialogState;
  close: () => void;
  confirmDelete: () => void;
}) {
  const instanceOf = (id: string) => ctx.org.instances.find((i) => i.id === id) ?? null;
  // Each dialog keeps showing its last content while it animates closed.
  const kindOf = (d: DialogState) =>
    d === null ? null : d.kind.startsWith("delete-") ? "delete" : d.kind === "shown-once" ? "once" : "form";
  const lastRef = useRef<Record<string, DialogState>>({});
  const current = kindOf(dialog);
  if (current) lastRef.current[current] = dialog;
  const formOpen = current === "form";
  const form = lastRef.current.form ?? null;
  const once = lastRef.current.once ?? null;
  const del = lastRef.current.delete ?? null;

  const deleting =
    del?.kind === "delete-account"
      ? {
          confirm: del.address,
          title: `Delete ${del.address}?`,
          body: "Its mail is deleted too. This can’t be undone.",
          action: "Delete mail account",
        }
      : del?.kind === "delete-domain"
        ? {
            confirm: del.domain,
            title: `Delete ${del.domain}?`,
            body: "Mail sent to it stops arriving here.",
            action: "Delete domain",
          }
        : del?.kind === "delete-instance"
          ? (() => {
              const inst = instanceOf(del.instanceId);
              const n = inst?.accounts.length ?? 0;
              return {
                confirm: inst?.primaryDomain ?? "",
                title: `Delete ${inst?.primaryDomain}?`,
                body: `Deletes ${inst?.domains.length === 1 ? "the domain" : `its ${inst?.domains.length} domains`}, ${n} mail ${n === 1 ? "account" : "accounts"} and all their mail. This can’t be undone.`,
                action: "Delete",
              };
            })()
          : null;

  return (
    <>
      <Dialog open={formOpen} onOpenChange={(o) => !o && close()}>
        <DialogContent className="sm:max-w-md">
          {form?.kind === "add-domain" && (
            <AddDomainDialog
              ctx={ctx}
              instance={form.instanceId ? instanceOf(form.instanceId) : null}
              onClose={close}
            />
          )}
          {form?.kind === "create-org" && <CreateOrgDialog ctx={ctx} onClose={close} />}
          {form?.kind === "create-account" && instanceOf(form.instanceId) && (
            <CreateAccountDialog ctx={ctx} instance={instanceOf(form.instanceId)!} onClose={close} />
          )}
          {form?.kind === "reset-password" && (
            <ResetPasswordDialog ctx={ctx} address={form.address} onClose={close} />
          )}
          {form?.kind === "setup-link" && (
            <SetupLinkDialog ctx={ctx} address={form.address} onClose={close} />
          )}
          {form?.kind === "quota" && instanceOf(form.instanceId) && (
            <QuotaDialog
              ctx={ctx}
              instance={instanceOf(form.instanceId)!}
              address={form.address}
              onClose={close}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={current === "once"}
        onOpenChange={() => {
          /* Closes only through Done. */
        }}
      >
        <DialogContent showCloseButton={false} className="sm:max-w-md">
          {once?.kind === "shown-once" && <ShownOnceDialog state={once} onDone={close} />}
        </DialogContent>
      </Dialog>

      <AlertDialog open={current === "delete"} onOpenChange={(o) => !o && close()}>
        <AlertDialogContent confirmText={deleting?.confirm ?? ""}>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting?.title}</AlertDialogTitle>
            <AlertDialogDescription>{deleting?.body}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogConfirmField />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>{deleting?.action}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ConsoleCommand({
  ctx,
  open,
  onOpenChange,
}: {
  ctx: ConsoleCtx;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const run = (fn: () => void) => () => {
    onOpenChange(false);
    fn();
  };
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Go to or do…" />
      <CommandList>
        <CommandEmpty>Nothing matches.</CommandEmpty>
        <CommandGroup heading="Go to">
          {ctx.org.instances.map((inst) => (
            <Fragment key={inst.id}>
              {SECTIONS.map((s) => (
                <CommandItem
                  key={s.key}
                  onSelect={run(() => ctx.go({ kind: s.key, instanceId: inst.id }))}
                >
                  <Glyph name={s.icon} />
                  {ctx.single ? s.label : `${inst.primaryDomain} › ${s.label}`}
                </CommandItem>
              ))}
            </Fragment>
          ))}
        </CommandGroup>
        <CommandGroup heading="Actions">
          {ctx.instance && admittedDomains(ctx.instance).length > 0 && (
            <CommandItem
              onSelect={run(() => ctx.open({ kind: "create-account", instanceId: ctx.instance!.id }))}
            >
              <Glyph name="plus" />
              Create mail account{ctx.single ? "" : ` at ${ctx.instance.primaryDomain}`}
            </CommandItem>
          )}
          <CommandItem onSelect={run(() => ctx.open({ kind: "add-domain", instanceId: null }))}>
            <Glyph name="plus" />
            Add a domain
          </CommandItem>
        </CommandGroup>
        {ctx.orgs.length > 1 && (
          <CommandGroup heading="Organizations">
            {ctx.orgs
              .filter((o) => o.id !== ctx.org.id)
              .map((o) => (
                <CommandItem key={o.id} onSelect={run(() => ctx.selectOrg(o.slug))}>
                  <Glyph name="home" />
                  {o.name}
                </CommandItem>
              ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}

function ConsolePrototype({ orgSlug }: { orgSlug: string | undefined }) {
  const navigate = useNavigate();
  const [orgs, setOrgs] = useState<OrgData[]>(INITIAL_ORGS);
  const org = orgs.find((o) => o.slug === orgSlug) ?? orgs[0]!;
  const defaultView = (o: OrgData): View =>
    o.instances.length === 1 ? { kind: "accounts", instanceId: o.instances[0]!.id } : { kind: "overview" };

  const [rawView, setView] = useState<View>(() => defaultView(org));
  const [dialog, setDialog] = useState<DialogState>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);

  // A view that points outside the current Organization falls back to its landing page.
  const viewInstance =
    rawView.kind === "overview" ? null : org.instances.find((i) => i.id === rawView.instanceId);
  const single = org.instances.length === 1;
  const view: View =
    rawView.kind === "overview"
      ? single
        ? defaultView(org)
        : rawView
      : viewInstance
        ? rawView
        : defaultView(org);
  const instance =
    view.kind === "overview" ? null : (org.instances.find((i) => i.id === view.instanceId) ?? null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const mutateOrg = (fn: (o: OrgData) => OrgData) =>
    setOrgs((prev) => prev.map((o) => (o.id === org.id ? fn(o) : o)));

  const updateInstance = (instanceId: string, patch: (inst: InstanceData) => InstanceData) =>
    mutateOrg((o) => ({
      ...o,
      instances: o.instances.map((i) => (i.id === instanceId ? patch(i) : i)),
    }));

  const selectOrg = (slug: string) => {
    const target = orgs.find((o) => o.slug === slug);
    if (!target) return;
    setView(defaultView(target));
    void navigate({ to: ".", search: (prev: object) => ({ ...prev, org: slug }), replace: true });
  };

  const checkDomain = (instanceId: string, domainName: string, publishedNow: boolean) => {
    setChecking(domainName);
    setTimeout(
      () => {
        // In the prototype, [ Check now ] behaves as if the records were just published.
        updateInstance(instanceId, (inst) => ({
          ...inst,
          domains: inst.domains.map((d) => {
            if (d.name !== domainName) return d;
            if (!publishedNow) return { ...d, checkedAt: "just now" };
            const records = d.records.map((r): RecordData =>
              r.result === "passes" ? r : { ...r, found: r.expected, result: "passes" },
            );
            if (!records.some((r) => r.kind === "dkim")) {
              records.push({
                kind: "dkim",
                type: "TXT",
                name: `haku1._domainkey.${d.name}`,
                expected: DKIM_VALUE,
                found: DKIM_VALUE,
                result: "passes",
              });
            }
            if (d.pending) toast.success(`${d.name} is verified`);
            return { ...d, pending: false, checkedAt: "just now", records };
          }),
        }));
        setChecking(null);
      },
      publishedNow ? 1400 : 700,
    );
  };

  const ctx: ConsoleCtx = {
    orgs,
    org,
    view,
    instance,
    single,
    checking,
    go: setView,
    selectOrg,
    open: setDialog,
    openCommand: () => setCommandOpen(true),
    checkDomain,
    updateInstance,
    addInstance: (inst) => mutateOrg((o) => ({ ...o, instances: [...o.instances, inst] })),
    createOrg: (name) => {
      const slug = slugify(name) || `org-${generateToken().slice(0, 6)}`;
      setOrgs((prev) => [...prev, { id: `org-${generateToken()}`, slug, name, instances: [] }]);
      setView({ kind: "overview" });
      void navigate({ to: ".", search: (prev: object) => ({ ...prev, org: slug }), replace: true });
    },
  };

  const confirmDelete = () => {
    if (!dialog) return;
    if (dialog.kind === "delete-account") {
      updateInstance(dialog.instanceId, (inst) => ({
        ...inst,
        accounts: inst.accounts.filter((a) => a.address !== dialog.address),
      }));
      toast.success(`Deleted ${dialog.address}`);
    } else if (dialog.kind === "delete-domain") {
      updateInstance(dialog.instanceId, (inst) => ({
        ...inst,
        domains: inst.domains.filter((d) => d.name !== dialog.domain),
      }));
      setView({ kind: "domains", instanceId: dialog.instanceId });
      toast.success(`Deleted ${dialog.domain}`);
    } else if (dialog.kind === "delete-instance") {
      const name = org.instances.find((i) => i.id === dialog.instanceId)?.primaryDomain;
      mutateOrg((o) => ({ ...o, instances: o.instances.filter((i) => i.id !== dialog.instanceId) }));
      setView({ kind: "overview" });
      toast.success(`Deleted ${name}`);
    }
    setDialog(null);
  };

  return (
    <>
      <ConsoleShell ctx={ctx} />
      <ConsoleCommand ctx={ctx} open={commandOpen} onOpenChange={setCommandOpen} />
      <ConsoleDialogs
        ctx={ctx}
        dialog={dialog}
        close={() => setDialog(null)}
        confirmDelete={confirmDelete}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Variant M: the Mail Account page at /mail-account (ADR 0021)
// ---------------------------------------------------------------------------

const MAIL_ACCOUNT = {
  address: "ada@northwind.io",
  orgName: "Northwind Labs",
  usedMb: 1420,
  quotaMb: 2048,
  received30d: 1321,
  sent30d: 423,
};

const COMMON_PASSWORDS = new Set([
  "password1234",
  "123456789012",
  "qwertyuiop12",
  "letmein12345",
  "welcome12345",
]);

/** The API's rules for a chosen password, as the page shows them. */
function passwordProblem(password: string): string | null {
  if (password.length < 12) return "Use at least 12 characters.";
  if (password.length > 128) return "Use at most 128 characters.";
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return "This password is too common. Choose another.";
  return null;
}

function MailAccountHeader({ onSignOut }: { onSignOut?: (() => void) | undefined }) {
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4 md:px-8">
        <Logo className="size-4" />
        <Text variant="heading" level={2} size="xs">
          HAKU.
        </Text>
        <Text render={<span />} size="xs" tone="muted">
          {MAIL_ACCOUNT.orgName}
        </Text>
        {onSignOut && (
          <Button variant="outline" size="sm" className="ml-auto" onClick={onSignOut}>
            Sign out
          </Button>
        )}
      </div>
    </header>
  );
}

/** A centred card over the ASCII field: setup and sign-in screens. */
function AuthScreen({
  title,
  description,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className="relative isolate flex flex-1 items-center justify-center overflow-hidden px-4 py-16">
      <AsciiBackground />
      <Card className="w-full max-w-sm gap-6 bg-background p-6">
        <div className="flex flex-col gap-2">
          <Text variant="heading" level={1} size="md">
            {title}
          </Text>
          {description && (
            <Text variant="muted" size="sm" render={<p />}>
              {description}
            </Text>
          )}
        </div>
        {children}
      </Card>
    </main>
  );
}

function PasswordFields({
  idPrefix,
  label,
  password,
  confirm,
  onPassword,
  onConfirm,
}: {
  idPrefix: string;
  label: string;
  password: string;
  confirm: string;
  onPassword: (v: string) => void;
  onConfirm: (v: string) => void;
}) {
  const problem = password.length > 0 ? passwordProblem(password) : null;
  const mismatch = confirm.length > 0 && confirm !== password;
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-new`}>{label}</FieldLabel>
        <Input
          id={`${idPrefix}-new`}
          type="password"
          autoComplete="new-password"
          value={password}
          aria-invalid={problem !== null}
          onChange={(e) => onPassword(e.target.value)}
        />
        <FieldDescription>
          {problem ? (
            <Text render={<span />} size="xs" tone="destructive">
              {problem}
            </Text>
          ) : (
            "At least 12 characters."
          )}
        </FieldDescription>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-confirm`}>Confirm password</FieldLabel>
        <Input
          id={`${idPrefix}-confirm`}
          type="password"
          autoComplete="new-password"
          value={confirm}
          aria-invalid={mismatch}
          onChange={(e) => onConfirm(e.target.value)}
        />
        {mismatch && (
          <FieldDescription>
            <Text render={<span />} size="xs" tone="destructive">
              The passwords don’t match.
            </Text>
          </FieldDescription>
        )}
      </Field>
    </>
  );
}

function passwordsValid(password: string, confirm: string) {
  return passwordProblem(password) === null && password === confirm;
}

function MailAccountPrototype({
  initialStep,
  selfDelete,
}: {
  initialStep: MailAccountStep;
  selfDelete: boolean;
}) {
  type Screen = "setup-confirm" | "setup-password" | "sign-in" | "account" | "deleted";
  const [screen, setScreen] = useState<Screen>(
    initialStep === "setup" ? "setup-confirm" : initialStep,
  );
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [address, setAddress] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [signInError, setSignInError] = useState<string | null>(null);
  const [current, setCurrent] = useState("");
  const [deleting, setDeleting] = useState(false);

  const resetPasswords = () => {
    setPassword("");
    setConfirm("");
    setCurrent("");
  };

  if (screen === "setup-confirm") {
    return (
      <div className="flex min-h-screen flex-col">
        <MailAccountHeader />
        <AuthScreen
          title="Set your password"
          description={
            <>
              For{" "}
              <Text render={<span />} tone="foreground">
                {MAIL_ACCOUNT.address}
              </Text>
              . This link works once.
            </>
          }
        >
          <Button onClick={() => setScreen("setup-password")}>
            Continue
          </Button>
        </AuthScreen>
      </div>
    );
  }

  if (screen === "setup-password") {
    return (
      <div className="flex min-h-screen flex-col">
        <MailAccountHeader />
        <AuthScreen
          title="Choose a password"
          description="You’ll use it in your mail apps and to sign in here."
        >
          <form
            className="flex flex-col gap-6"
            onSubmit={(e) => {
              e.preventDefault();
              resetPasswords();
              setScreen("account");
              toast.success("Password set");
            }}
          >
            <FieldGroup>
              <PasswordFields
                idPrefix="setup"
                label="Password"
                password={password}
                confirm={confirm}
                onPassword={setPassword}
                onConfirm={setConfirm}
              />
            </FieldGroup>
            <Button type="submit" disabled={!passwordsValid(password, confirm)}>
              Set password
            </Button>
          </form>
        </AuthScreen>
      </div>
    );
  }

  if (screen === "sign-in") {
    return (
      <div className="flex min-h-screen flex-col">
        <MailAccountHeader />
        <AuthScreen title="Sign in to your mail account">
          <form
            className="flex flex-col gap-6"
            onSubmit={(e) => {
              e.preventDefault();
              if (address.trim().toLowerCase() !== MAIL_ACCOUNT.address) {
                setSignInError("That address and password don’t match.");
                return;
              }
              setSignInPassword("");
              setSignInError(null);
              setScreen("account");
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="sign-in-address">Email address</FieldLabel>
                <Input
                  id="sign-in-address"
                  type="email"
                  autoComplete="username"
                  value={address}
                  onChange={(e) => {
                    setAddress(e.target.value);
                    setSignInError(null);
                  }}
                  placeholder={MAIL_ACCOUNT.address}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="sign-in-password">Password</FieldLabel>
                <Input
                  id="sign-in-password"
                  type="password"
                  autoComplete="current-password"
                  value={signInPassword}
                  onChange={(e) => {
                    setSignInPassword(e.target.value);
                    setSignInError(null);
                  }}
                />
                {signInError && (
                  <FieldDescription>
                    <Text render={<span />} size="xs" tone="destructive">
                      {signInError}
                    </Text>
                  </FieldDescription>
                )}
              </Field>
            </FieldGroup>
            <Button
              type="submit"
              disabled={address.trim() === "" || signInPassword === ""}
            >
              Sign in
            </Button>
          </form>
        </AuthScreen>
      </div>
    );
  }

  if (screen === "deleted") {
    return (
      <div className="flex min-h-screen flex-col">
        <MailAccountHeader />
        <AuthScreen
          title="Mail account deleted"
          description={`${MAIL_ACCOUNT.address} and its mail are gone.`}
        >
          <span />
        </AuthScreen>
      </div>
    );
  }

  const storagePct = Math.round((MAIL_ACCOUNT.usedMb / MAIL_ACCOUNT.quotaMb) * 100);

  return (
    <div className="flex min-h-screen flex-col">
      <MailAccountHeader
        onSignOut={() => {
          setAddress("");
          setScreen("sign-in");
        }}
      />
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 pb-16 md:px-8">
        <PageHeader>
          <PageHeaderRow>
            <PageHeaderTitle>{MAIL_ACCOUNT.address}</PageHeaderTitle>
          </PageHeaderRow>
        </PageHeader>

        <div className="grid gap-4 sm:grid-cols-3">
          <Card className="gap-2 p-4">
            <Text variant="caption">Storage</Text>
            <Text variant="stat" numeric>
              {formatMb(MAIL_ACCOUNT.usedMb)}
            </Text>
            <ProgressBar
              label="Storage used"
              hideLabel
              value={MAIL_ACCOUNT.usedMb}
              max={MAIL_ACCOUNT.quotaMb}
              color="var(--foreground)"
            />
            <Text variant="caption" numeric>
              {storagePct}% of {formatMb(MAIL_ACCOUNT.quotaMb)}
            </Text>
          </Card>
          <Card className="gap-2 p-4">
            <Text variant="caption">Received</Text>
            <Text variant="stat" numeric>
              {MAIL_ACCOUNT.received30d.toLocaleString("en")}
            </Text>
            <Text variant="caption">Last 30 days</Text>
          </Card>
          <Card className="gap-2 p-4">
            <Text variant="caption">Sent</Text>
            <Text variant="stat" numeric>
              {MAIL_ACCOUNT.sent30d.toLocaleString("en")}
            </Text>
            <Text variant="caption">Last 30 days</Text>
          </Card>
        </div>

        <SettingsGroup title="Mail apps" hint="Sign in with your address and password.">
          <div className="grid gap-4 sm:grid-cols-2">
            <CopyField label="Server" value={EDGE_HOST} />
            <CopyField label="Username" value={MAIL_ACCOUNT.address} />
            <CopyField label="IMAP port" value="993" />
            <CopyField label="SMTP port" value="465" />
          </div>
        </SettingsGroup>

        <SettingsGroup title="Password" hint="Mail apps will ask for the new one.">
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              resetPasswords();
              toast.success("Password changed");
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="change-current">Current password</FieldLabel>
                <Input
                  id="change-current"
                  type="password"
                  autoComplete="current-password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                />
              </Field>
              <PasswordFields
                idPrefix="change"
                label="New password"
                password={password}
                confirm={confirm}
                onPassword={setPassword}
                onConfirm={setConfirm}
              />
            </FieldGroup>
            <div>
              <Button
                type="submit"
                variant="outline"
                disabled={current === "" || !passwordsValid(password, confirm)}
              >
                Change password
              </Button>
            </div>
          </form>
        </SettingsGroup>

        {selfDelete && (
          <SettingsGroup title="Delete mail account" hint="Deletes your mail too.">
            <div>
              <Button variant="destructive" onClick={() => setDeleting(true)}>
                Delete mail account
              </Button>
            </div>
          </SettingsGroup>
        )}
      </main>

      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent confirmText={MAIL_ACCOUNT.address}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {MAIL_ACCOUNT.address}?</AlertDialogTitle>
            <AlertDialogDescription>
              Your mail is deleted too. This can’t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogConfirmField />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => setScreen("deleted")}>
              Delete mail account
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Root
// ---------------------------------------------------------------------------

function ResourcePagesPrototype() {
  const { variant, org, step, selfDelete } = Route.useSearch();
  return (
    <>
      <Toaster theme="dark" />
      {variant === "M" ? (
        <MailAccountPrototype initialStep={step ?? "setup"} selfDelete={selfDelete !== "off"} />
      ) : (
        <ConsolePrototype orgSlug={org} />
      )}
      <PrototypeSwitcher variants={VARIANTS} current={variant} />
    </>
  );
}
