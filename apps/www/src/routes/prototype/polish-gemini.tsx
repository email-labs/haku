// PROTOTYPE (#273): Polished console (variant A, collapsible sidebar) and end-user Mail Account page (variant M). Throwaway; never merge to main.
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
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
import { Badge } from "@haku/ui/components/badge";
import { BarChart } from "@haku/ui/components/bar-chart";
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
  CommandFooter,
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
import { Divider } from "@haku/ui/components/divider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@haku/ui/components/dropdown-menu";
import {
  Empty,
  EmptyArt,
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
import { SegmentedControl } from "@haku/ui/components/segmented-control";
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
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "@haku/ui/components/sidebar";
import { Toaster } from "@haku/ui/components/sonner";
import { Sparkline } from "@haku/ui/components/sparkline";
import { StatusGlyph, type StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Step, Steps } from "@haku/ui/components/steps";
import { Switch } from "@haku/ui/components/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@haku/ui/components/tabs";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { PrototypeSwitcher, type PrototypeVariant } from "../../prototype/variant-switcher";

// ---------------------------------------------------------------------------
// Route & search params
// ---------------------------------------------------------------------------

type VariantKey = "A" | "M";
type ScreenKey = "overview" | "accounts" | "domains" | "domain-detail" | "settings";

const VARIANTS: readonly PrototypeVariant[] = [
  { key: "A", name: "Console" },
  { key: "M", name: "Mail account" },
];

const VARIANT_KEYS = new Set<string>(VARIANTS.map((v) => v.key));
const SCREEN_KEYS = new Set<string>(["overview", "accounts", "domains", "domain-detail", "settings"]);

interface PrototypeSearch {
  variant: VariantKey;
  org?: string | undefined;
  screen?: ScreenKey | undefined;
}

export const Route = createFileRoute("/prototype/polish-gemini")({
  validateSearch: (search: Record<string, unknown>): PrototypeSearch => {
    const rawVariant = typeof search.variant === "string" ? search.variant.toUpperCase() : "A";
    const variant: VariantKey = VARIANT_KEYS.has(rawVariant) ? (rawVariant as VariantKey) : "A";
    const org = typeof search.org === "string" && search.org.trim() ? search.org.trim() : undefined;
    const rawScreen = typeof search.screen === "string" ? search.screen : undefined;
    const screen =
      rawScreen && SCREEN_KEYS.has(rawScreen) ? (rawScreen as ScreenKey) : undefined;
    return { variant, org, screen };
  },
  component: ConsolePolishPrototype,
});

// ---------------------------------------------------------------------------
// Domain model & initial in-memory data
// ---------------------------------------------------------------------------

const EDGE_HOST = "mail.haku.example";

type RecordCheckResult = "passes" | "missing" | "mismatched" | "unknown";

interface DnsRecordData {
  id: string;
  kind: "ownership" | "mx" | "dkim";
  label: string;
  type: "TXT" | "MX";
  name: string;
  expected: string;
  found: string | null;
  result: RecordCheckResult;
  checkedAt: string;
  note?: string | undefined;
}

interface DomainData {
  name: string;
  isPrimary: boolean;
  pending: boolean;
  records: DnsRecordData[];
}

interface MailAccountData {
  address: string;
  domain: string;
  usedMb: number;
  quotaMb: number | null;
  lastSignIn: string;
  createdAt: string;
  received7d: number;
  sent7d: number;
  trend7d: number[];
  setupLinkExpiresAt: string | null;
}

/** One isolated mail server (never called "Instance" in the UI; named by its Primary Domain). */
interface MailScopeData {
  id: string;
  slug: string;
  displayName: string;
  primaryDomain: string;
  quotaGb: number;
  usedGb: number;
  defaultAccountQuotaMb: number;
  billingManaged: boolean;
  allowSelfDelete: boolean;
  domains: DomainData[];
  accounts: MailAccountData[];
}

interface OrgData {
  id: string;
  slug: string;
  name: string;
  ownerEmail: string;
  scopes: MailScopeData[];
}

function makeDkimRecord(domain: string, selector: string, result: RecordCheckResult): DnsRecordData {
  return {
    id: `dkim-${domain}-${selector}`,
    kind: "dkim",
    label: `DKIM selector (${selector})`,
    type: "TXT",
    name: `${selector}._domainkey.${domain}`,
    expected: "v=DKIM1; k=ed25519; p=MCowBQYDK2VwAyEAv8m7L2pQ9xK4hW1nR6tY3uC0fB5jD8eA2sG9vX1zK=",
    found:
      result === "passes"
        ? "v=DKIM1; k=ed25519; p=MCowBQYDK2VwAyEAv8m7L2pQ9xK4hW1nR6tY3uC0fB5jD8eA2sG9vX1zK="
        : null,
    result,
    checkedAt: result === "unknown" ? "4m ago" : "12m ago",
    note:
      result === "unknown"
        ? "Lookup timed out at the upstream resolver. Check again in a moment."
        : undefined,
  };
}

const INITIAL_ORGS: OrgData[] = [
  {
    id: "org-northwind",
    slug: "northwind",
    name: "Northwind Labs",
    ownerEmail: "ada@northwind.io",
    scopes: [
      {
        id: "sc-nw-main",
        slug: "northwind-io",
        displayName: "Northwind Mail",
        primaryDomain: "northwind.io",
        quotaGb: 20,
        usedGb: 4.8,
        defaultAccountQuotaMb: 2048,
        billingManaged: false,
        allowSelfDelete: false,
        domains: [
          {
            name: "northwind.io",
            isPrimary: true,
            pending: false,
            records: [
              {
                id: "nw-own",
                kind: "ownership",
                label: "Ownership TXT",
                type: "TXT",
                name: "_haku.northwind.io",
                expected: "haku-verification=nw_7f3a91c04e2b8d55",
                found: "haku-verification=nw_7f3a91c04e2b8d55",
                result: "passes",
                checkedAt: "12m ago",
              },
              {
                id: "nw-mx",
                kind: "mx",
                label: "MX",
                type: "MX",
                name: "northwind.io",
                expected: `10 ${EDGE_HOST}`,
                found: `10 ${EDGE_HOST}`,
                result: "passes",
                checkedAt: "12m ago",
              },
              makeDkimRecord("northwind.io", "haku1", "passes"),
            ],
          },
          {
            name: "northwind.dev",
            isPrimary: false,
            pending: false,
            records: [
              {
                id: "nwd-own",
                kind: "ownership",
                label: "Ownership TXT",
                type: "TXT",
                name: "_haku.northwind.dev",
                expected: "haku-verification=nwd_2a1b80f3c94e7d12",
                found: "haku-verification=nwd_2a1b80f3c94e7d12",
                result: "passes",
                checkedAt: "18m ago",
              },
              {
                id: "nwd-mx",
                kind: "mx",
                label: "MX",
                type: "MX",
                name: "northwind.dev",
                expected: `10 ${EDGE_HOST}`,
                found: `10 ${EDGE_HOST}`,
                result: "passes",
                checkedAt: "18m ago",
              },
              makeDkimRecord("northwind.dev", "haku1", "passes"),
            ],
          },
          {
            name: "mail.northwind.io",
            isPrimary: false,
            pending: false,
            records: [
              {
                id: "nwm-own",
                kind: "ownership",
                label: "Ownership TXT",
                type: "TXT",
                name: "_haku.mail.northwind.io",
                expected: "haku-verification=nwm_9e0c44b217a1d6f8",
                found: "haku-verification=nwm_9e0c44b217a1d6f8",
                result: "passes",
                checkedAt: "4m ago",
              },
              {
                id: "nwm-mx",
                kind: "mx",
                label: "MX",
                type: "MX",
                name: "mail.northwind.io",
                expected: `10 ${EDGE_HOST}`,
                found: "10 mx.legacy-provider.net",
                result: "mismatched",
                checkedAt: "4m ago",
                note: "Inbound mail will not reach Haku until MX points here. You can still create mail accounts.",
              },
              makeDkimRecord("mail.northwind.io", "haku1", "unknown"),
            ],
          },
        ],
        accounts: [
          {
            address: "ada@northwind.io",
            domain: "northwind.io",
            usedMb: 1420,
            quotaMb: 2048,
            lastSignIn: "6m ago",
            createdAt: "14 Oct 2026",
            received7d: 412,
            sent7d: 138,
            trend7d: [48, 62, 55, 71, 64, 52, 60],
            setupLinkExpiresAt: null,
          },
          {
            address: "billing@northwind.io",
            domain: "northwind.io",
            usedMb: 610,
            quotaMb: null,
            lastSignIn: "1d ago",
            createdAt: "15 Oct 2026",
            received7d: 196,
            sent7d: 45,
            trend7d: [22, 30, 28, 35, 29, 24, 28],
            setupLinkExpiresAt: null,
          },
          {
            address: "bruno@northwind.io",
            domain: "northwind.io",
            usedMb: 890,
            quotaMb: null,
            lastSignIn: "2h ago",
            createdAt: "15 Oct 2026",
            received7d: 284,
            sent7d: 92,
            trend7d: [31, 44, 39, 52, 41, 35, 42],
            setupLinkExpiresAt: null,
          },
          {
            address: "deploy@northwind.dev",
            domain: "northwind.dev",
            usedMb: 320,
            quotaMb: null,
            lastSignIn: "5h ago",
            createdAt: "4 Nov 2026",
            received7d: 144,
            sent7d: 12,
            trend7d: [18, 21, 24, 19, 26, 15, 21],
            setupLinkExpiresAt: null,
          },
          {
            address: "hana@northwind.io",
            domain: "northwind.io",
            usedMb: 0,
            quotaMb: null,
            lastSignIn: "never",
            createdAt: "16 Dec 2026",
            received7d: 0,
            sent7d: 0,
            trend7d: [0, 0, 0, 0, 0, 0, 0],
            setupLinkExpiresAt: "23 Dec 2026",
          },
          {
            address: "ops@northwind.dev",
            domain: "northwind.dev",
            usedMb: 1150,
            quotaMb: 4096,
            lastSignIn: "18m ago",
            createdAt: "2 Nov 2026",
            received7d: 910,
            sent7d: 64,
            trend7d: [110, 145, 132, 160, 140, 98, 125],
            setupLinkExpiresAt: null,
          },
          {
            address: "support@mail.northwind.io",
            domain: "mail.northwind.io",
            usedMb: 410,
            quotaMb: null,
            lastSignIn: "3d ago",
            createdAt: "19 Nov 2026",
            received7d: 88,
            sent7d: 31,
            trend7d: [12, 14, 11, 16, 13, 9, 13],
            setupLinkExpiresAt: null,
          },
        ],
      },
      {
        id: "sc-nw-studio",
        slug: "studio-example",
        displayName: "Studio Mail",
        primaryDomain: "studio.example",
        quotaGb: 10,
        usedGb: 1.9,
        defaultAccountQuotaMb: 2048,
        billingManaged: true,
        allowSelfDelete: true,
        domains: [
          {
            name: "studio.example",
            isPrimary: true,
            pending: false,
            records: [
              {
                id: "st-own",
                kind: "ownership",
                label: "Ownership TXT",
                type: "TXT",
                name: "_haku.studio.example",
                expected: "haku-verification=st_4d8f20a1b7c93e61",
                found: "haku-verification=st_4d8f20a1b7c93e61",
                result: "passes",
                checkedAt: "1h ago",
              },
              {
                id: "st-mx",
                kind: "mx",
                label: "MX",
                type: "MX",
                name: "studio.example",
                expected: `10 ${EDGE_HOST}`,
                found: `10 ${EDGE_HOST}`,
                result: "passes",
                checkedAt: "1h ago",
              },
              makeDkimRecord("studio.example", "haku1", "passes"),
            ],
          },
        ],
        accounts: [
          {
            address: "chloe@studio.example",
            domain: "studio.example",
            usedMb: 780,
            quotaMb: null,
            lastSignIn: "14m ago",
            createdAt: "22 Sep 2026",
            received7d: 218,
            sent7d: 89,
            trend7d: [28, 34, 31, 38, 30, 26, 31],
            setupLinkExpiresAt: null,
          },
          {
            address: "hello@studio.example",
            domain: "studio.example",
            usedMb: 540,
            quotaMb: null,
            lastSignIn: "1h ago",
            createdAt: "22 Sep 2026",
            received7d: 174,
            sent7d: 61,
            trend7d: [20, 25, 29, 27, 24, 22, 27],
            setupLinkExpiresAt: null,
          },
          {
            address: "invoices@studio.example",
            domain: "studio.example",
            usedMb: 190,
            quotaMb: null,
            lastSignIn: "4d ago",
            createdAt: "10 Oct 2026",
            received7d: 42,
            sent7d: 8,
            trend7d: [5, 7, 6, 8, 5, 4, 7],
            setupLinkExpiresAt: null,
          },
          {
            address: "press@studio.example",
            domain: "studio.example",
            usedMb: 390,
            quotaMb: 1024,
            lastSignIn: "2d ago",
            createdAt: "5 Oct 2026",
            received7d: 64,
            sent7d: 14,
            trend7d: [7, 11, 8, 12, 9, 8, 9],
            setupLinkExpiresAt: null,
          },
        ],
      },
      {
        id: "sc-nw-pending",
        slug: "launch-lab-dev",
        displayName: "Launch Lab",
        primaryDomain: "launch-lab.dev",
        quotaGb: 5,
        usedGb: 0,
        defaultAccountQuotaMb: 1024,
        billingManaged: false,
        allowSelfDelete: false,
        domains: [
          {
            name: "launch-lab.dev",
            isPrimary: true,
            pending: true,
            records: [
              {
                id: "ll-own",
                kind: "ownership",
                label: "Ownership TXT",
                type: "TXT",
                name: "_haku.launch-lab.dev",
                expected: "haku-verification=ll_c31e9a4f8b2d0761",
                found: null,
                result: "missing",
                checkedAt: "3m ago",
                note: "Publish this TXT record to verify ownership.",
              },
              {
                id: "ll-mx",
                kind: "mx",
                label: "MX",
                type: "MX",
                name: "launch-lab.dev",
                expected: `10 ${EDGE_HOST}`,
                found: "10 park-mx.registrar.example",
                result: "mismatched",
                checkedAt: "3m ago",
              },
            ],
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
    ownerEmail: "founder@acme.com",
    scopes: [
      {
        id: "sc-acme-main",
        slug: "acme-com",
        displayName: "Acme Mail",
        primaryDomain: "acme.com",
        quotaGb: 10,
        usedGb: 2.3,
        defaultAccountQuotaMb: 2048,
        billingManaged: false,
        allowSelfDelete: false,
        domains: [
          {
            name: "acme.com",
            isPrimary: true,
            pending: false,
            records: [
              {
                id: "ac-own",
                kind: "ownership",
                label: "Ownership TXT",
                type: "TXT",
                name: "_haku.acme.com",
                expected: "haku-verification=ac_5b2d71e8f9a40c33",
                found: "haku-verification=ac_5b2d71e8f9a40c33",
                result: "passes",
                checkedAt: "25m ago",
              },
              {
                id: "ac-mx",
                kind: "mx",
                label: "MX",
                type: "MX",
                name: "acme.com",
                expected: `10 ${EDGE_HOST}`,
                found: `10 ${EDGE_HOST}`,
                result: "passes",
                checkedAt: "25m ago",
              },
              makeDkimRecord("acme.com", "haku1", "passes"),
            ],
          },
        ],
        accounts: [
          {
            address: "founder@acme.com",
            domain: "acme.com",
            usedMb: 1120,
            quotaMb: 4096,
            lastSignIn: "11m ago",
            createdAt: "3 Aug 2026",
            received7d: 312,
            sent7d: 104,
            trend7d: [38, 46, 51, 49, 44, 39, 45],
            setupLinkExpiresAt: null,
          },
          {
            address: "hello@acme.com",
            domain: "acme.com",
            usedMb: 640,
            quotaMb: null,
            lastSignIn: "45m ago",
            createdAt: "3 Aug 2026",
            received7d: 240,
            sent7d: 78,
            trend7d: [31, 38, 35, 42, 33, 28, 33],
            setupLinkExpiresAt: null,
          },
          {
            address: "legal@acme.com",
            domain: "acme.com",
            usedMb: 120,
            quotaMb: 1024,
            lastSignIn: "never",
            createdAt: "15 Dec 2026",
            received7d: 4,
            sent7d: 0,
            trend7d: [0, 1, 0, 1, 1, 0, 1],
            setupLinkExpiresAt: "22 Dec 2026",
          },
          {
            address: "sales@acme.com",
            domain: "acme.com",
            usedMb: 420,
            quotaMb: null,
            lastSignIn: "1d ago",
            createdAt: "18 Aug 2026",
            received7d: 128,
            sent7d: 52,
            trend7d: [16, 20, 18, 22, 19, 14, 19],
            setupLinkExpiresAt: null,
          },
        ],
      },
    ],
  },
];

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

function formatMb(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb} MB`;
}

function generatePassword(): string {
  const words = ["cedar", "flint", "harbor", "lumen", "quartz", "sable", "thistle", "verve"];
  const pick = (i: number) => words[Math.floor(Math.random() * words.length + i) % words.length];
  const digits = String(Math.floor(1000 + Math.random() * 9000));
  return `${pick(0)}-${pick(3)}-${digits}-${pick(5)}`;
}

function generateToken(): string {
  return Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 10);
}

function recordResultToState(result: RecordCheckResult): StatusState {
  switch (result) {
    case "passes":
      return "success";
    case "missing":
      return "error";
    case "mismatched":
      return "warning";
    case "unknown":
      return "neutral";
  }
}

function recordResultWord(result: RecordCheckResult): string {
  switch (result) {
    case "passes":
      return "Passes";
    case "missing":
      return "Missing";
    case "mismatched":
      return "Mismatched";
    case "unknown":
      return "Unknown";
  }
}

function domainStatus(domain: DomainData): { state: StatusState; label: string } {
  if (domain.pending) return { state: "warning", label: "Pending" };
  if (domain.records.some((r) => r.result === "missing")) {
    return { state: "error", label: "Records missing" };
  }
  if (domain.records.some((r) => r.result === "mismatched")) {
    return { state: "warning", label: "MX warning" };
  }
  if (domain.records.some((r) => r.result === "unknown")) {
    return { state: "neutral", label: "Check unknown" };
  }
  return { state: "success", label: "Verified" };
}

function scopeStatus(scope: MailScopeData): { state: StatusState; label: string } {
  const primary = scope.domains.find((d) => d.isPrimary) ?? scope.domains[0];
  if (!primary) return { state: "neutral", label: "No domain" };
  if (primary.pending) return { state: "warning", label: "Pending" };
  if (scope.domains.some((d) => d.pending)) return { state: "warning", label: "Pending domain" };
  if (scope.domains.some((d) => d.records.some((r) => r.result === "missing"))) {
    return { state: "error", label: "Action needed" };
  }
  if (
    scope.domains.some((d) =>
      d.records.some((r) => r.result === "mismatched" || r.result === "unknown"),
    )
  ) {
    return { state: "warning", label: "DNS warning" };
  }
  return { state: "success", label: "Ready" };
}

function domainSetupStep(domain: DomainData): number {
  if (!domain.pending) return 3;
  const own = domain.records.find((r) => r.kind === "ownership");
  if (own?.result === "passes") return 3;
  return 1;
}

// ---------------------------------------------------------------------------
// Shared layout primitives
// ---------------------------------------------------------------------------

function Section({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Text variant="heading" level={2} size="xs" tone="muted">
            {title}
          </Text>
          {hint && (
            <Text variant="caption" render={<p />}>
              {hint}
            </Text>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function SettingsGroup({
  title,
  hint,
  divided = false,
  children,
}: {
  title: string;
  hint?: string | undefined;
  divided?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-8">
      {divided && <Divider color="var(--foreground)" strength={0.3} decorative />}
      <div className="grid gap-6 md:grid-cols-rail">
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
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  description,
  descriptionTone = "muted",
  trend,
  trendLabel,
  children,
}: {
  label: string;
  value: React.ReactNode;
  description?: string;
  descriptionTone?: "muted" | "warning" | "success" | "destructive";
  trend?: readonly number[];
  trendLabel?: string;
  children?: React.ReactNode;
}) {
  return (
    <Card className="gap-2 px-4 py-4">
      <Text variant="caption">{label}</Text>
      <Text variant="stat">{value}</Text>
      {trend && trendLabel && (
        <Sparkline data={trend} label={trendLabel} color="var(--foreground)" height={28} />
      )}
      {children}
      {description && (
        <Text variant="caption" tone={descriptionTone}>
          {description}
        </Text>
      )}
    </Card>
  );
}

function Crumbs({ items }: { items: { label: string; go?: (() => void) | undefined }[] }) {
  if (items.length <= 1) return null;
  return (
    <Breadcrumb>
      <BreadcrumbList>
        {items.map((item, idx) => (
          <Fragment key={`${item.label}-${idx}`}>
            {idx > 0 && <BreadcrumbSeparator />}
            <BreadcrumbItem>
              {item.go ? (
                <BreadcrumbLink
                  render={
                    <button type="button" onClick={item.go}>
                      <Text render={<span />} size="xs">
                        {item.label}
                      </Text>
                    </button>
                  }
                />
              ) : (
                <BreadcrumbPage>{item.label}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

function OrgSwitcher({
  orgs,
  currentOrg,
  onSelectOrg,
  onCreateOrg,
}: {
  orgs: OrgData[];
  currentOrg: OrgData;
  onSelectOrg: (orgSlug: string) => void;
  onCreateOrg: () => void;
}) {
  const [query, setQuery] = useState("");
  const filtered = orgs.filter(
    (o) =>
      o.name.toLowerCase().includes(query.toLowerCase()) ||
      o.slug.toLowerCase().includes(query.toLowerCase()) ||
      o.ownerEmail.toLowerCase().includes(query.toLowerCase()),
  );

  const singlePrimary =
    currentOrg.scopes.length === 1 ? currentOrg.scopes[0]?.primaryDomain : undefined;

  return (
    <DropdownMenu onOpenChange={(open) => !open && setQuery("")}>
      <DropdownMenuTrigger
        render={<SidebarMenuButton size="lg" variant="outline" className="pl-3" />}
      >
        <Text
          render={
            <span className="grid size-8 shrink-0 place-items-center border border-input bg-muted/40" />
          }
          size="xs"
          tone="foreground"
        >
          {currentOrg.name.charAt(0).toUpperCase()}
        </Text>
        <span className="flex min-w-0 flex-1 flex-col text-left">
          <Text render={<span className="truncate" />} size="sm" tone="foreground">
            {currentOrg.name}
          </Text>
          {singlePrimary && (
            <Text variant="caption" render={<span className="truncate" />}>
              {singlePrimary}
            </Text>
          )}
        </span>
        <Text render={<span className="inline-flex shrink-0" />} size="xs" tone="muted">
          <Glyph name="chevrons-vertical" />
        </Text>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        <div className="border-b border-border p-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find organization"
            aria-label="Find organization"
            className="h-7"
            onKeyDown={(e) => e.stopPropagation()}
          />
        </div>
        <DropdownMenuGroup>
          <DropdownMenuLabel>Organizations</DropdownMenuLabel>
          {filtered.length === 0 ? (
            <div className="px-2 py-3">
              <Text variant="caption">No organization matches.</Text>
            </div>
          ) : (
            filtered.map((org) => (
              <DropdownMenuItem
                key={org.id}
                onClick={() => onSelectOrg(org.slug)}
                className="flex items-center justify-between gap-2 py-2"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <Text size="xs" tone="foreground" render={<span className="truncate" />}>
                    {org.name}
                  </Text>
                  <Text variant="caption" render={<span className="truncate" />}>
                    {org.ownerEmail}
                  </Text>
                </div>
                {org.id === currentOrg.id && <Glyph name="check" />}
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onCreateOrg}>
          <Glyph name="plus" />
          <span>Create organization</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// Console Controller Types
// ---------------------------------------------------------------------------

interface ConsoleCtx {
  orgs: OrgData[];
  org: OrgData;
  scope: MailScopeData | null;
  screen: ScreenKey;
  selectedDomain: DomainData | null;
  isSingleScope: boolean;
  checkingDomain: string | null;
  selectOrg: (orgSlug: string) => void;
  goOverview: () => void;
  goScopeSection: (scopeId: string, section: "accounts" | "domains" | "settings") => void;
  goDomainDetail: (scopeId: string, domainName: string) => void;
  openAddDomain: (mode: { kind: "new-scope" } | { kind: "add-to-scope"; scopeId: string }) => void;
  openCreateAccount: (scopeId: string) => void;
  openAccountStats: (scopeId: string, address: string) => void;
  openAccountQuota: (scopeId: string, address: string) => void;
  openResetPassword: (scopeId: string, address: string) => void;
  openIssueSetupLink: (scopeId: string, address: string) => void;
  openDeleteAccount: (scopeId: string, address: string) => void;
  openDeleteDomain: (scopeId: string, domainName: string) => void;
  openDeleteScope: (scopeId: string) => void;
  openCommandPalette: () => void;
  openCreateOrg: () => void;
  checkDomainRecords: (scopeId: string, domainName: string) => void;
  makePrimaryDomain: (scopeId: string, domainName: string) => void;
  updateScopeSettings: (
    scopeId: string,
    patch: Partial<
      Pick<
        MailScopeData,
        "displayName" | "slug" | "quotaGb" | "defaultAccountQuotaMb" | "allowSelfDelete"
      >
    >,
  ) => void;
}

// ---------------------------------------------------------------------------
// Console Screens (Variant A)
// ---------------------------------------------------------------------------

function OverviewScreen({ ctx, dialogOpen }: { ctx: ConsoleCtx; dialogOpen: boolean }) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    setSelectedIdx((i) => Math.min(i, Math.max(0, ctx.org.scopes.length - 1)));
  }, [ctx.org.scopes.length]);

  useEffect(() => {
    if (dialogOpen || ctx.org.scopes.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) {
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(ctx.org.scopes.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter" && !(e.target as HTMLElement | null)?.closest("button, a")) {
        const target = ctx.org.scopes[selectedIdx];
        if (!target) return;
        e.preventDefault();
        const primary = target.domains.find((d) => d.isPrimary);
        if (primary?.pending) {
          ctx.goDomainDetail(target.id, primary.name);
        } else {
          ctx.goScopeSection(target.id, "accounts");
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctx, dialogOpen, selectedIdx]);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>{ctx.org.name}</PageHeaderTitle>
          </div>
          <PageHeaderActions>
            <Button onClick={() => ctx.openAddDomain({ kind: "new-scope" })}>
              <Glyph name="plus" data-icon="inline-start" />
              Add domain
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      {ctx.org.scopes.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt variant="domains" />
          <EmptyHeader>
            <EmptyTitle>No domains yet</EmptyTitle>
            <EmptyDescription>
              Add a domain to start creating mail accounts and receiving mail.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.openAddDomain({ kind: "new-scope" })}>
              <Glyph name="plus" data-icon="inline-start" />
              Add domain
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <Ledger columns="1.4fr 10rem 7rem 9rem 1rem" minWidth="42rem">
          <LedgerHeader>
            <Text render={<span />} size="xs" tone="muted">
              Primary domain
            </Text>
            <Text render={<span />} size="xs" tone="muted">
              Status
            </Text>
            <Text render={<span />} size="xs" tone="muted">
              Mail accounts
            </Text>
            <Text render={<span />} size="xs" tone="muted">
              Storage
            </Text>
            <span />
          </LedgerHeader>
          {ctx.org.scopes.map((sc, i) => {
            const st = scopeStatus(sc);
            const extraDomains = sc.domains.length - 1;
            return (
              <LedgerRow
                key={sc.id}
                selected={i === selectedIdx}
                onMouseEnter={() => setSelectedIdx(i)}
                onClick={() => {
                  const primary = sc.domains.find((d) => d.isPrimary);
                  if (primary?.pending) {
                    ctx.goDomainDetail(sc.id, primary.name);
                  } else {
                    ctx.goScopeSection(sc.id, "accounts");
                  }
                }}
              >
                <LedgerCell>
                  <div className="flex items-center gap-2">
                    <Text render={<span className="truncate" />} tone="foreground">
                      {sc.primaryDomain}
                    </Text>
                    {extraDomains > 0 && (
                      <Text variant="caption" render={<span className="shrink-0" />}>
                        +{extraDomains}
                      </Text>
                    )}
                  </div>
                </LedgerCell>
                <LedgerCell>
                  <StatusMark state={st.state}>{st.label}</StatusMark>
                </LedgerCell>
                <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
                  {sc.accounts.length}
                </Text>
                <LedgerCell>
                  <div className="flex flex-col gap-1">
                    <Text variant="caption" numeric>
                      {sc.usedGb.toFixed(1)} / {sc.quotaGb} GB
                    </Text>
                    <ProgressBar
                      label={`Storage for ${sc.primaryDomain}`}
                      hideLabel
                      value={sc.usedGb}
                      max={sc.quotaGb}
                      color="var(--foreground)"
                    />
                  </div>
                </LedgerCell>
                <Text render={<span className="inline-flex" />} size="sm" tone="muted">
                  <Glyph name="caret-right" />
                </Text>
              </LedgerRow>
            );
          })}
        </Ledger>
      )}
    </div>
  );
}

function MailAccountsScreen({ ctx, scope }: { ctx: ConsoleCtx; scope: MailScopeData }) {
  const [prefix, setPrefix] = useState("");
  const [domainFilter, setDomainFilter] = useState("all");

  useEffect(() => {
    setPrefix("");
    setDomainFilter("all");
  }, [scope.id]);

  const admittedDomains = scope.domains.filter((d) => !d.pending);
  const filtered = scope.accounts.filter((a) => {
    const matchesPrefix =
      prefix.trim() === "" || a.address.toLowerCase().startsWith(prefix.trim().toLowerCase());
    const matchesDomain = domainFilter === "all" || a.domain === domainFilter;
    return matchesPrefix && matchesDomain;
  });

  const isFiltered = prefix.trim() !== "" || domainFilter !== "all";

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        {!ctx.isSingleScope && (
          <Crumbs
            items={[
              { label: ctx.org.name, go: ctx.goOverview },
              { label: scope.primaryDomain },
            ]}
          />
        )}
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Mail accounts</PageHeaderTitle>
          </div>
          {admittedDomains.length > 0 && (
            <PageHeaderActions>
              <Button onClick={() => ctx.openCreateAccount(scope.id)}>
                <Glyph name="plus" data-icon="inline-start" />
                Create mail account
              </Button>
            </PageHeaderActions>
          )}
        </PageHeaderRow>
      </PageHeader>

      {admittedDomains.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt variant="domains" />
          <EmptyHeader>
            <EmptyTitle>Verify {scope.primaryDomain} first</EmptyTitle>
            <EmptyDescription>
              Publish the ownership TXT record before creating mail accounts.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.goDomainDetail(scope.id, scope.primaryDomain)}>
              View required records
            </Button>
          </EmptyContent>
        </Empty>
      ) : scope.accounts.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt variant="mail" />
          <EmptyHeader>
            <EmptyTitle>No mail accounts yet</EmptyTitle>
            <EmptyDescription>
              Create a mail account to send and receive mail at {scope.primaryDomain}.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.openCreateAccount(scope.id)}>
              <Glyph name="plus" data-icon="inline-start" />
              Create mail account
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-48 flex-1">
              <Input
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="Filter by address prefix"
                aria-label="Filter by address prefix"
              />
            </div>
            {scope.domains.length > 1 && (
              <Select
                value={domainFilter}
                onValueChange={(v) => setDomainFilter(v ?? "all")}
              >
                <SelectTrigger className="w-48" aria-label="Filter by domain">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All domains</SelectItem>
                  {scope.domains.map((d) => (
                    <SelectItem key={d.name} value={d.name}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {isFiltered && (
              <Text variant="caption" numeric>
                {filtered.length} of {scope.accounts.length}
              </Text>
            )}
          </div>

          {filtered.length === 0 ? (
            <Empty className="border border-dashed border-border p-8">
              <EmptyHeader>
                <EmptyTitle>No mail accounts match</EmptyTitle>
                <EmptyDescription>
                  No address starts with &ldquo;{prefix}&rdquo;.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button
                  variant="outline"
                  onClick={() => {
                    setPrefix("");
                    setDomainFilter("all");
                  }}
                >
                  Clear filter
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <Ledger columns="1.5fr 10rem 7rem 3rem" minWidth="40rem">
              <LedgerHeader>
                <Text render={<span />} size="xs" tone="muted">
                  Address
                </Text>
                <Text render={<span />} size="xs" tone="muted">
                  Storage quota
                </Text>
                <Text render={<span />} size="xs" tone="muted">
                  Last sign-in
                </Text>
                <span />
              </LedgerHeader>
              {filtered.map((acc) => {
                const effectiveQuota = acc.quotaMb ?? scope.defaultAccountQuotaMb;
                return (
                  <LedgerRow key={acc.address}>
                    <LedgerCell>
                      <div className="flex items-center gap-2">
                        <Text render={<span className="truncate" />} tone="foreground">
                          {acc.address}
                        </Text>
                        {acc.setupLinkExpiresAt && (
                          <Badge variant="outline">Setup link</Badge>
                        )}
                      </div>
                    </LedgerCell>
                    <LedgerCell>
                      <div className="flex flex-col gap-1">
                        <Text variant="caption" numeric>
                          {formatMb(acc.usedMb)} / {formatMb(effectiveQuota)}
                        </Text>
                        <ProgressBar
                          label={`Storage for ${acc.address}`}
                          hideLabel
                          value={acc.usedMb}
                          max={effectiveQuota}
                          color={
                            acc.usedMb / effectiveQuota > 0.85
                              ? "var(--warning)"
                              : "var(--foreground)"
                          }
                        />
                      </div>
                    </LedgerCell>
                    <Text
                      render={<LedgerCell />}
                      size="sm"
                      tone={acc.lastSignIn === "never" ? "warning" : "muted"}
                    >
                      {acc.lastSignIn}
                    </Text>
                    <LedgerActions>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="outline"
                              size="icon-sm"
                              aria-label={`Actions for ${acc.address}`}
                            />
                          }
                        >
                          <Glyph name="more-vertical" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() => ctx.openAccountStats(scope.id, acc.address)}
                          >
                            Statistics
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => ctx.openAccountQuota(scope.id, acc.address)}
                          >
                            Change storage quota
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => ctx.openIssueSetupLink(scope.id, acc.address)}
                          >
                            Create setup link
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => ctx.openResetPassword(scope.id, acc.address)}
                          >
                            Reset password
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => ctx.openDeleteAccount(scope.id, acc.address)}
                          >
                            Delete mail account
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </LedgerActions>
                  </LedgerRow>
                );
              })}
            </Ledger>
          )}
        </>
      )}
    </div>
  );
}

function DomainsScreen({
  ctx,
  scope,
  dialogOpen,
}: {
  ctx: ConsoleCtx;
  scope: MailScopeData;
  dialogOpen: boolean;
}) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    setSelectedIdx((i) => Math.min(i, Math.max(0, scope.domains.length - 1)));
  }, [scope.domains.length]);

  useEffect(() => {
    if (dialogOpen || scope.domains.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) {
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(scope.domains.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter" && !(e.target as HTMLElement | null)?.closest("button, a")) {
        const target = scope.domains[selectedIdx];
        if (!target) return;
        e.preventDefault();
        ctx.goDomainDetail(scope.id, target.name);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctx, dialogOpen, scope.domains, scope.id, selectedIdx]);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        {!ctx.isSingleScope && (
          <Crumbs
            items={[
              { label: ctx.org.name, go: ctx.goOverview },
              { label: scope.primaryDomain },
            ]}
          />
        )}
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Domains</PageHeaderTitle>
          </div>
        </PageHeaderRow>
      </PageHeader>

      <Ledger columns="1.4fr 11rem 8rem 1rem" minWidth="38rem">
        <LedgerHeader>
          <Text render={<span />} size="xs" tone="muted">
            Domain
          </Text>
          <Text render={<span />} size="xs" tone="muted">
            Status
          </Text>
          <Text render={<span />} size="xs" tone="muted">
            Record checks
          </Text>
          <span />
        </LedgerHeader>
        {scope.domains.map((dom, i) => {
          const st = domainStatus(dom);
          const passing = dom.records.filter((r) => r.result === "passes").length;
          return (
            <LedgerRow
              key={dom.name}
              selected={i === selectedIdx}
              onMouseEnter={() => setSelectedIdx(i)}
              onClick={() => ctx.goDomainDetail(scope.id, dom.name)}
            >
              <LedgerCell>
                <div className="flex items-center gap-2">
                  <Text render={<span className="truncate" />} tone="foreground">
                    {dom.name}
                  </Text>
                  {dom.isPrimary && scope.domains.length > 1 && (
                    <Badge variant="secondary">Primary</Badge>
                  )}
                </div>
              </LedgerCell>
              <LedgerCell>
                <StatusMark state={st.state}>{st.label}</StatusMark>
              </LedgerCell>
              <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
                {passing} of {dom.records.length}
              </Text>
              <Text render={<span className="inline-flex" />} size="sm" tone="muted">
                <Glyph name="caret-right" />
              </Text>
            </LedgerRow>
          );
        })}
      </Ledger>
    </div>
  );
}

function DomainDetailScreen({
  ctx,
  scope,
  domain,
  dialogOpen,
}: {
  ctx: ConsoleCtx;
  scope: MailScopeData;
  domain: DomainData;
  dialogOpen: boolean;
}) {
  const isChecking = ctx.checkingDomain === domain.name;
  const accountsOnDomain = scope.accounts.filter((a) => a.domain === domain.name).length;
  const hasOtherDomains = scope.domains.length > 1;
  const canDelete = accountsOnDomain === 0 && (!domain.isPrimary || !hasOtherDomains);
  const deleteBlockReason =
    accountsOnDomain > 0
      ? `Remove its ${accountsOnDomain} mail ${accountsOnDomain === 1 ? "account" : "accounts"} first.`
      : domain.isPrimary && hasOtherDomains
        ? "Make another domain primary in Settings first."
        : null;

  useEffect(() => {
    if (dialogOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        ctx.goScopeSection(scope.id, "domains");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctx, dialogOpen, scope.id]);

  const crumbs = ctx.isSingleScope
    ? [
        { label: "Domains", go: () => ctx.goScopeSection(scope.id, "domains") },
        { label: domain.name },
      ]
    : [
        { label: ctx.org.name, go: ctx.goOverview },
        { label: scope.primaryDomain, go: () => ctx.goScopeSection(scope.id, "accounts") },
        { label: "Domains", go: () => ctx.goScopeSection(scope.id, "domains") },
        { label: domain.name },
      ];

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <Crumbs items={crumbs} />
        <PageHeaderRow>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <PageHeaderTitle>{domain.name}</PageHeaderTitle>
              {domain.pending && <Badge variant="outline">Pending domain</Badge>}
            </div>
            <PageHeaderDescription>
              Publish these required records at your DNS provider.
            </PageHeaderDescription>
          </div>
          <PageHeaderActions>
            <Button
              variant="outline"
              disabled={isChecking}
              onClick={() => ctx.checkDomainRecords(scope.id, domain.name)}
            >
              <Glyph name="refresh" data-icon="inline-start" />
              {isChecking ? "Checking…" : "Check now"}
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      {isChecking && (
        <ProgressBar label="Running record checks" value={null} color="var(--foreground)" />
      )}

      {domain.pending && (
        <Steps current={domainSetupStep(domain)} aria-label="Domain verification">
          <Step label="Add domain" />
          <Step label="Publish records" />
          <Step label="Verify ownership" />
          <Step label="Ready" />
        </Steps>
      )}

      <Section title="Required records">
        <div className="flex flex-col gap-4">
          {domain.records.map((rec) => {
            const state: StatusState = isChecking ? "loading" : recordResultToState(rec.result);
            const word = isChecking ? "Checking" : recordResultWord(rec.result);
            return (
              <Card
                key={rec.id}
                className={cn(
                  "gap-0 py-0",
                  rec.result === "missing" && "border-destructive/50",
                  rec.result === "mismatched" && "border-warning/50",
                )}
              >
                <div className="flex flex-wrap items-center gap-4 border-b border-border px-4 py-3">
                  <Text render={<span className="w-10" />} size="xs" tone="muted">
                    {rec.type}
                  </Text>
                  <Text size="sm" tone="foreground">
                    {rec.label}
                  </Text>
                  <StatusMark state={state}>{word}</StatusMark>
                  <Text variant="caption" render={<span className="ml-auto" />}>
                    checked {rec.checkedAt}
                  </Text>
                </div>
                <div className="grid gap-4 px-4 py-4 sm:grid-cols-split">
                  <CopyField label="Name" value={rec.name} />
                  <CopyField label="Value" value={rec.expected} />
                </div>
                {rec.result === "mismatched" && rec.found && (
                  <div className="border-t border-border bg-muted/30 px-4 py-3">
                    <Text variant="caption" tone="warning" render={<p />}>
                      Found: <Text variant="code">{rec.found}</Text>
                    </Text>
                  </div>
                )}
                {rec.note && (
                  <Text
                    variant="caption"
                    tone={
                      rec.result === "missing"
                        ? "destructive"
                        : rec.result === "mismatched"
                          ? "warning"
                          : "muted"
                    }
                    render={<p />}
                    className="border-t border-border px-4 py-3"
                  >
                    {rec.note}
                  </Text>
                )}
              </Card>
            );
          })}
        </div>
      </Section>

      <SettingsGroup
        title="Danger zone"
        hint={!hasOtherDomains ? "Deleting the last domain removes all mail accounts and mail." : undefined}
        divided
      >
        <Card className="gap-0 border-destructive/40 py-0">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />}>Delete {domain.name}</Text>
              <Text variant="caption" tone={deleteBlockReason ? "warning" : "muted"}>
                {deleteBlockReason ??
                  (!hasOtherDomains
                    ? "Removes this domain, its mail accounts and stored mail."
                    : "Removes this domain and its DNS routing.")}
              </Text>
            </div>
            <Button
              variant="destructive"
              disabled={!canDelete}
              onClick={() => ctx.openDeleteDomain(scope.id, domain.name)}
            >
              Delete domain
            </Button>
          </div>
        </Card>
      </SettingsGroup>
    </div>
  );
}

function ScopeSettingsScreen({ ctx, scope }: { ctx: ConsoleCtx; scope: MailScopeData }) {
  const [name, setName] = useState(scope.displayName);
  const [slug, setSlug] = useState(scope.slug);
  const [quotaGb, setQuotaGb] = useState(String(scope.quotaGb));
  const [defaultMb, setDefaultMb] = useState(String(scope.defaultAccountQuotaMb));

  useEffect(() => {
    setName(scope.displayName);
    setSlug(scope.slug);
    setQuotaGb(String(scope.quotaGb));
    setDefaultMb(String(scope.defaultAccountQuotaMb));
  }, [scope.id, scope.displayName, scope.slug, scope.quotaGb, scope.defaultAccountQuotaMb]);

  const slugChanged = slug.trim() !== scope.slug;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        {!ctx.isSingleScope && (
          <Crumbs
            items={[
              { label: ctx.org.name, go: ctx.goOverview },
              { label: scope.primaryDomain },
            ]}
          />
        )}
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Settings</PageHeaderTitle>
          </div>
        </PageHeaderRow>
      </PageHeader>

      <SettingsGroup title="Identity" hint="Used in URLs, the management API and the CLI.">
        <Card className="gap-4 px-4 py-4">
          <Field>
            <FieldLabel htmlFor="sc-name">Name</FieldLabel>
            <Input id="sc-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="sc-slug">Slug</FieldLabel>
            <Input
              id="sc-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
            />
            <FieldDescription>
              /{ctx.org.slug}/{slug || scope.slug}/mail-accounts
            </FieldDescription>
          </Field>
          {slugChanged && (
            <Alert variant="warning">
              <AlertTitle>Changing the slug breaks existing links</AlertTitle>
              <AlertDescription>
                Old slugs are not redirected. Links, scripts and CLI commands using {scope.slug}{" "}
                will stop working.
              </AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end">
            <Button
              variant="outline"
              onClick={() => {
                if (!slug.trim()) {
                  toast.error("Slug cannot be empty.");
                  return;
                }
                ctx.updateScopeSettings(scope.id, {
                  displayName: name.trim() || scope.primaryDomain,
                  slug: slug.trim(),
                });
              }}
            >
              Save
            </Button>
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup
        title="Storage quota"
        hint="Total storage and the default given to new mail accounts."
        divided
      >
        <Card className="gap-4 px-4 py-4">
          <Field>
            <FieldLabel htmlFor="sc-quota">Total storage quota (GB)</FieldLabel>
            <Input
              id="sc-quota"
              inputMode="numeric"
              value={quotaGb}
              disabled={scope.billingManaged}
              onChange={(e) => setQuotaGb(e.target.value)}
            />
            <FieldDescription>
              {scope.billingManaged
                ? "Managed by your billing plan."
                : `${scope.usedGb.toFixed(1)} of ${scope.quotaGb} GB used.`}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="sc-default-mb">Default per mail account (MB)</FieldLabel>
            <Input
              id="sc-default-mb"
              inputMode="numeric"
              value={defaultMb}
              onChange={(e) => setDefaultMb(e.target.value)}
            />
          </Field>
          <div className="flex justify-end">
            <Button
              variant="outline"
              onClick={() => {
                const parsedGb = Number.parseFloat(quotaGb);
                const parsedMb = Number.parseInt(defaultMb, 10);
                if (!scope.billingManaged && (!Number.isFinite(parsedGb) || parsedGb < 1)) {
                  toast.error("Enter a total storage quota of at least 1 GB.");
                  return;
                }
                if (!Number.isFinite(parsedMb) || parsedMb < 64) {
                  toast.error("Default mail account quota must be at least 64 MB.");
                  return;
                }
                ctx.updateScopeSettings(scope.id, {
                  quotaGb: scope.billingManaged ? scope.quotaGb : parsedGb,
                  defaultAccountQuotaMb: parsedMb,
                });
              }}
            >
              Save
            </Button>
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup
        title="Domains"
        hint={`Domains sharing storage and mail accounts with ${scope.primaryDomain}.`}
        divided
      >
        <Card className="gap-0 py-0">
          {scope.domains.map((dom) => (
            <div
              key={dom.name}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 last:border-b-0"
            >
              <div className="flex items-center gap-2">
                <Text size="sm" tone="foreground">
                  {dom.name}
                </Text>
                {dom.isPrimary && <Badge variant="secondary">Primary</Badge>}
                {dom.pending && <Badge variant="outline">Pending</Badge>}
              </div>
              <div className="flex items-center gap-2">
                {!dom.isPrimary && !dom.pending && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => ctx.makePrimaryDomain(scope.id, dom.name)}
                  >
                    Make primary
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => ctx.goDomainDetail(scope.id, dom.name)}
                >
                  Records
                </Button>
              </div>
            </div>
          ))}
          <div className="flex items-center justify-end border-t border-border bg-muted/20 px-4 py-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => ctx.openAddDomain({ kind: "add-to-scope", scopeId: scope.id })}
            >
              <Glyph name="plus" data-icon="inline-start" />
              Add domain
            </Button>
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup
        title="Mail account page"
        hint="Controls what people can do at /mail-account."
        divided
      >
        <Card className="gap-0 py-0">
          <div className="flex items-center justify-between gap-6 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />} size="sm" tone="foreground">
                Allow mail accounts to delete themselves
              </Text>
              <Text variant="caption">
                Off by default so the organization retains mailboxes when someone leaves.
              </Text>
            </div>
            <Switch
              aria-label="Allow mail accounts to delete themselves"
              checked={scope.allowSelfDelete}
              onCheckedChange={(checked) =>
                ctx.updateScopeSettings(scope.id, { allowSelfDelete: checked })
              }
            />
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup title="Danger zone" hint="Permanent and cannot be undone." divided>
        <Card className="gap-0 border-destructive/50 py-0">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />}>Delete {scope.primaryDomain}</Text>
              <Text variant="caption">
                Deletes {scope.domains.length}{" "}
                {scope.domains.length === 1 ? "domain" : "domains"}, {scope.accounts.length} mail{" "}
                {scope.accounts.length === 1 ? "account" : "accounts"} and all stored mail.
              </Text>
            </div>
            <Button variant="destructive" onClick={() => ctx.openDeleteScope(scope.id)}>
              Delete {scope.primaryDomain}
            </Button>
          </div>
        </Card>
      </SettingsGroup>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Variant A: Console Shell (collapsible sidebar)
// ---------------------------------------------------------------------------

function SidebarActionClose({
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

function VariantAConsole({ ctx, dialogOpen }: { ctx: ConsoleCtx; dialogOpen: boolean }) {
  const [openMap, setOpenMap] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(ctx.org.scopes.map((s) => [s.id, s.id === ctx.scope?.id])),
  );

  useEffect(() => {
    if (ctx.scope) {
      setOpenMap((prev) => ({ ...prev, [ctx.scope!.id]: true }));
    }
  }, [ctx.scope?.id]);

  return (
    <Text render={<SidebarProvider className="min-h-screen" />} size="sm">
      <Sidebar>
        <SidebarHeader className="gap-4 p-4">
          <div className="flex items-center gap-2 px-1">
            <Logo className="size-4" />
            <Text variant="title" size="xs" render={<span />}>
              HAKU.
            </Text>
          </div>
          <OrgSwitcher
            orgs={ctx.orgs}
            currentOrg={ctx.org}
            onSelectOrg={ctx.selectOrg}
            onCreateOrg={ctx.openCreateOrg}
          />
        </SidebarHeader>

        <SidebarContent className="gap-2 px-2">
          <SidebarGroup className="gap-3">
            <Text
              render={
                <Button
                  variant="outline"
                  onClick={ctx.openCommandPalette}
                  className="w-full justify-start px-3"
                />
              }
              size="xs"
              tone="muted"
            >
              <Glyph name="search" data-icon="inline-start" />
              Search
              <KbdGroup className="ml-auto">
                <Kbd>⌘</Kbd>
                <Kbd>K</Kbd>
              </KbdGroup>
            </Text>

            {ctx.isSingleScope && ctx.scope ? (
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarActionClose
                    active={ctx.screen === "accounts"}
                    onSelect={() => ctx.goScopeSection(ctx.scope!.id, "accounts")}
                  >
                    <Glyph name="mail" />
                    <Text render={<span />}>Mail accounts</Text>
                  </SidebarActionClose>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarActionClose
                    active={ctx.screen === "domains" || ctx.screen === "domain-detail"}
                    onSelect={() => ctx.goScopeSection(ctx.scope!.id, "domains")}
                  >
                    <Glyph name="globe" />
                    <Text render={<span />}>Domains</Text>
                  </SidebarActionClose>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarActionClose
                    active={ctx.screen === "settings"}
                    onSelect={() => ctx.goScopeSection(ctx.scope!.id, "settings")}
                  >
                    <Glyph name="settings" />
                    <Text render={<span />}>Settings</Text>
                  </SidebarActionClose>
                </SidebarMenuItem>
              </SidebarMenu>
            ) : (
              <>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarActionClose
                      active={ctx.screen === "overview"}
                      onSelect={ctx.goOverview}
                    >
                      <Glyph name="grid" />
                      <Text render={<span />}>Overview</Text>
                    </SidebarActionClose>
                  </SidebarMenuItem>
                </SidebarMenu>

                <SidebarSeparator className="mx-0 my-1" />

                <SidebarMenu className="gap-1">
                  {ctx.org.scopes.map((sc) => {
                    const st = scopeStatus(sc);
                    const isOpen = openMap[sc.id] ?? false;
                    const isCurrentScope = ctx.screen !== "overview" && ctx.scope?.id === sc.id;
                    return (
                      <Collapsible
                        key={sc.id}
                        open={isOpen}
                        onOpenChange={(next) => setOpenMap((prev) => ({ ...prev, [sc.id]: next }))}
                      >
                        <SidebarMenuItem>
                          <CollapsibleTrigger className="flex h-8 w-full items-center gap-2 px-2 py-1 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring">
                            <StatusGlyph state={st.state} />
                            <Text
                              render={<span className="min-w-0 flex-1 truncate" />}
                              size="xs"
                              tone={isCurrentScope ? "foreground" : "muted"}
                            >
                              {sc.primaryDomain}
                            </Text>
                            <Text render={<span className="inline-flex shrink-0" />} size="xs" tone="muted">
                              <Glyph name={isOpen ? "chevron-down" : "caret-right"} />
                            </Text>
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <SidebarMenuSub>
                              <SidebarMenuSubItem>
                                <SidebarMenuSubButton
                                  render={<button type="button" className="w-full" />}
                                  isActive={isCurrentScope && ctx.screen === "accounts"}
                                  onClick={() => ctx.goScopeSection(sc.id, "accounts")}
                                >
                                  <Glyph name="mail" />
                                  <span>Mail accounts</span>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                              <SidebarMenuSubItem>
                                <SidebarMenuSubButton
                                  render={<button type="button" className="w-full" />}
                                  isActive={
                                    isCurrentScope &&
                                    (ctx.screen === "domains" || ctx.screen === "domain-detail")
                                  }
                                  onClick={() => ctx.goScopeSection(sc.id, "domains")}
                                >
                                  <Glyph name="globe" />
                                  <span>Domains</span>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                              <SidebarMenuSubItem>
                                <SidebarMenuSubButton
                                  render={<button type="button" className="w-full" />}
                                  isActive={isCurrentScope && ctx.screen === "settings"}
                                  onClick={() => ctx.goScopeSection(sc.id, "settings")}
                                >
                                  <Glyph name="settings" />
                                  <span>Settings</span>
                                </SidebarMenuSubButton>
                              </SidebarMenuSubItem>
                            </SidebarMenuSub>
                          </CollapsibleContent>
                        </SidebarMenuItem>
                      </Collapsible>
                    );
                  })}
                </SidebarMenu>
              </>
            )}
          </SidebarGroup>

          <SidebarGroup className="mt-auto">
            <Button
              variant="outline"
              size="sm"
              className="w-full justify-start"
              onClick={() => ctx.openAddDomain({ kind: "new-scope" })}
            >
              <Glyph name="plus" data-icon="inline-start" />
              Add domain
            </Button>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="p-4">
          <div className="flex items-center gap-3 border-t border-sidebar-border px-2 pt-3">
            <Text
              render={<span className="grid size-7 shrink-0 place-items-center border border-input" />}
              size="xs"
              tone="foreground"
            >
              {ctx.org.ownerEmail.charAt(0).toUpperCase()}
            </Text>
            <Text variant="caption" render={<span className="truncate" />}>
              {ctx.org.ownerEmail}
            </Text>
          </div>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0">
        <div className="flex h-12 items-center border-b border-border px-4 md:hidden">
          <SidebarTrigger />
        </div>
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-6 pb-20 md:px-10 md:py-8">
          {ctx.screen === "overview" || !ctx.scope ? (
            <OverviewScreen ctx={ctx} dialogOpen={dialogOpen} />
          ) : ctx.screen === "accounts" ? (
            <MailAccountsScreen ctx={ctx} scope={ctx.scope} />
          ) : ctx.screen === "domains" ? (
            <DomainsScreen ctx={ctx} scope={ctx.scope} dialogOpen={dialogOpen} />
          ) : ctx.screen === "domain-detail" && ctx.selectedDomain ? (
            <DomainDetailScreen
              ctx={ctx}
              scope={ctx.scope}
              domain={ctx.selectedDomain}
              dialogOpen={dialogOpen}
            />
          ) : (
            <ScopeSettingsScreen ctx={ctx} scope={ctx.scope} />
          )}
        </div>
      </SidebarInset>
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Variant M: End-user Mail Account Page (/mail-account, ADR 0021)
// ---------------------------------------------------------------------------

const COMMON_PASSWORDS = new Set([
  "password1234",
  "123456789012",
  "qwertyuiop12",
  "letmein12345",
  "welcome12345",
]);

function validateMailPassword(pw: string): string | null {
  if (pw.length === 0) return null;
  if (pw.length < 12) return "Password must be at least 12 characters.";
  if (pw.length > 128) return "Password must be at most 128 characters.";
  if (COMMON_PASSWORDS.has(pw.toLowerCase())) {
    return "This password is on the list of common or breached passwords. Choose another.";
  }
  return null;
}

const MAIL_ACCOUNT_STATS_7D = [
  { label: "Mon", values: { received: 52, sent: 18 } },
  { label: "Tue", values: { received: 64, sent: 22 } },
  { label: "Wed", values: { received: 58, sent: 19 } },
  { label: "Thu", values: { received: 73, sent: 25 } },
  { label: "Fri", values: { received: 61, sent: 20 } },
  { label: "Sat", values: { received: 29, sent: 9 } },
  { label: "Sun", values: { received: 34, sent: 11 } },
];

const MAIL_ACCOUNT_STATS_30D = [
  { label: "W1", values: { received: 310, sent: 98 } },
  { label: "W2", values: { received: 348, sent: 112 } },
  { label: "W3", values: { received: 292, sent: 89 } },
  { label: "W4", values: { received: 371, sent: 124 } },
];

const MAIL_STAT_SERIES = [
  { key: "received", label: "Received", color: "var(--foreground)" },
  { key: "sent", label: "Sent", color: "var(--info)" },
];

function VariantMMailAccountPage() {
  const [mode, setMode] = useState<"home" | "sign-in" | "setup-confirm" | "setup-password">("home");
  const [allowSelfDelete, setAllowSelfDelete] = useState(true);
  const [deleted, setDeleted] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const [setupPw, setSetupPw] = useState("");
  const [setupPwConfirm, setSetupPwConfirm] = useState("");
  const [signInAddress, setSignInAddress] = useState("ada@northwind.io");
  const [signInPw, setSignInPw] = useState("");

  const [statRange, setStatRange] = useState<"7d" | "30d">("7d");
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmNewPw, setConfirmNewPw] = useState("");

  const setupErr = validateMailPassword(setupPw);
  const setupMismatch = setupPwConfirm.length > 0 && setupPw !== setupPwConfirm;
  const changeErr = validateMailPassword(newPw);
  const changeMismatch = confirmNewPw.length > 0 && newPw !== confirmNewPw;

  const address = "ada@northwind.io";
  const orgName = "Northwind Labs";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Product header */}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-4 px-4 md:px-8">
          <div className="flex items-center gap-3">
            <Logo className="size-4" />
            <Text variant="title" size="xs" render={<span />}>
              HAKU.
            </Text>
            <Text variant="caption">·</Text>
            <Text size="xs" tone="foreground">
              {orgName}
            </Text>
          </div>
          {mode === "home" && !deleted && (
            <div className="flex items-center gap-3">
              <Text size="xs" tone="muted" className="hidden sm:inline">
                {address}
              </Text>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setMode("sign-in");
                  toast("Signed out");
                }}
              >
                Sign out
              </Button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-4 py-8 pb-24 md:px-8">
        {deleted ? (
          <Empty className="border border-dashed border-border p-10">
            <EmptyArt variant="mail" />
            <EmptyHeader>
              <EmptyTitle>Mail account deleted</EmptyTitle>
              <EmptyDescription>
                {address} and all its stored messages have been removed.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() => {
                  setDeleted(false);
                  setMode("home");
                }}
              >
                Back to account
              </Button>
            </EmptyContent>
          </Empty>
        ) : mode === "setup-confirm" ? (
          <div className="mx-auto flex w-full max-w-md flex-col items-center gap-6 py-8">
            <EmptyArt variant="mail" />
            <Card className="w-full gap-5 p-6">
              <div className="flex flex-col gap-2">
                <Text variant="heading" level={1} size="lg">
                  Set your password
                </Text>
                <Text variant="muted" size="xs">
                  Continue to choose a password for{" "}
                  <Text tone="foreground" render={<span />}>
                    {address}
                  </Text>{" "}
                  at {orgName}. This setup link works once and expires in 6 days.
                </Text>
              </div>
              <Button onClick={() => setMode("setup-password")}>Continue</Button>
            </Card>
          </div>
        ) : mode === "setup-password" ? (
          <div className="mx-auto flex w-full max-w-md flex-col items-center gap-6 py-8">
            <Card className="w-full gap-5 p-6">
              <div className="flex flex-col gap-1">
                <Text variant="heading" level={1} size="lg">
                  Choose a password
                </Text>
                <Text variant="muted" size="xs">
                  {address}
                </Text>
              </div>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="setup-pw">New password</FieldLabel>
                  <Input
                    id="setup-pw"
                    type="password"
                    value={setupPw}
                    onChange={(e) => setSetupPw(e.target.value)}
                    placeholder="12 to 128 characters"
                  />
                  {setupErr && (
                    <FieldDescription>
                      <Text tone="destructive" size="xs" render={<span />}>
                        {setupErr}
                      </Text>
                    </FieldDescription>
                  )}
                </Field>
                <Field>
                  <FieldLabel htmlFor="setup-pw-confirm">Confirm password</FieldLabel>
                  <Input
                    id="setup-pw-confirm"
                    type="password"
                    value={setupPwConfirm}
                    onChange={(e) => setSetupPwConfirm(e.target.value)}
                  />
                  {setupMismatch && (
                    <FieldDescription>
                      <Text tone="destructive" size="xs" render={<span />}>
                        Passwords do not match.
                      </Text>
                    </FieldDescription>
                  )}
                </Field>
              </FieldGroup>
              <Button
                disabled={setupPw.length < 12 || Boolean(setupErr) || setupPw !== setupPwConfirm}
                onClick={() => {
                  setSetupPw("");
                  setSetupPwConfirm("");
                  setMode("home");
                  toast.success("Password set");
                }}
              >
                Set password
              </Button>
            </Card>
          </div>
        ) : mode === "sign-in" ? (
          <div className="mx-auto flex w-full max-w-md flex-col items-center gap-6 py-8">
            <EmptyArt variant="mail" />
            <Card className="w-full gap-5 p-6">
              <div className="flex flex-col gap-1">
                <Text variant="heading" level={1} size="lg">
                  Sign in
                </Text>
                <Text variant="muted" size="xs">
                  Use your mail account address and password.
                </Text>
              </div>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="ma-addr">Email address</FieldLabel>
                  <Input
                    id="ma-addr"
                    type="email"
                    value={signInAddress}
                    onChange={(e) => setSignInAddress(e.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="ma-pw">Password</FieldLabel>
                  <Input
                    id="ma-pw"
                    type="password"
                    value={signInPw}
                    onChange={(e) => setSignInPw(e.target.value)}
                  />
                </Field>
              </FieldGroup>
              <Button
                onClick={() => {
                  setSignInPw("");
                  setMode("home");
                  toast.success(`Signed in as ${signInAddress}`);
                }}
              >
                Sign in
              </Button>
            </Card>
          </div>
        ) : (
          <>
            <PageHeader>
              <PageHeaderRow>
                <div>
                  <PageHeaderTitle>{address}</PageHeaderTitle>
                </div>
              </PageHeaderRow>
            </PageHeader>

            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard label="Storage" value="1.42 GB" description="1.42 of 2.00 GB">
                <ProgressBar
                  label="Storage quota"
                  hideLabel
                  value={1.42}
                  max={2.0}
                  color="var(--foreground)"
                />
              </StatCard>
              <StatCard label="Received (7d)" value="371" description="1,321 in 30 days" />
              <StatCard label="Sent (7d)" value="124" description="423 in 30 days" />
            </div>

            <Section title="Connect a mail app">
              <Card className="gap-4 p-4">
                <Tabs defaultValue="manual">
                  <TabsList>
                    <TabsTrigger value="manual">Manual</TabsTrigger>
                    <TabsTrigger value="apple">Apple Mail</TabsTrigger>
                    <TabsTrigger value="thunderbird">Thunderbird</TabsTrigger>
                  </TabsList>

                  <TabsContent value="manual" className="pt-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <CopyField label="Username" value={address} />
                      <CopyField label="Host" value={EDGE_HOST} />
                      <CopyField label="IMAP port (TLS)" value="993" />
                      <CopyField label="SMTP port (TLS)" value="465" />
                      <CopyField label="SMTP port (STARTTLS)" value="587" />
                      <CopyField label="JMAP URL" value={`https://${EDGE_HOST}/jmap`} />
                    </div>
                  </TabsContent>

                  <TabsContent value="apple" className="pt-4">
                    <div className="flex flex-col gap-4">
                      <Text size="xs" tone="muted">
                        Download a configuration profile for macOS, iPhone or iPad. Apple Mail will
                        prompt once for your password.
                      </Text>
                      <div>
                        <Button
                          variant="outline"
                          onClick={() => toast.success("Downloaded ada-northwind-io.mobileconfig")}
                        >
                          Download profile (.mobileconfig)
                        </Button>
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="thunderbird" className="pt-4">
                    <Text size="xs" tone="muted">
                      Open Thunderbird, choose New Mail Account, and enter {address} with your
                      password. Settings are discovered automatically.
                    </Text>
                  </TabsContent>
                </Tabs>
              </Card>
            </Section>

            <Section
              title="Activity"
              action={
                <SegmentedControl
                  aria-label="Activity range"
                  value={statRange}
                  onValueChange={(v) => setStatRange(v as "7d" | "30d")}
                  options={[
                    { value: "7d", label: "7d" },
                    { value: "30d", label: "30d" },
                  ]}
                />
              }
            >
              <Card className="p-4">
                <BarChart
                  key={statRange}
                  label={`Received and sent, last ${statRange}`}
                  series={MAIL_STAT_SERIES}
                  data={statRange === "7d" ? MAIL_ACCOUNT_STATS_7D : MAIL_ACCOUNT_STATS_30D}
                />
              </Card>
            </Section>

            <Section title="Password" hint="Updates IMAP, SMTP, JMAP and this page immediately.">
              <Card className="gap-4 p-4">
                <FieldGroup>
                  <Field>
                    <FieldLabel htmlFor="ch-cur">Current password</FieldLabel>
                    <Input
                      id="ch-cur"
                      type="password"
                      value={currentPw}
                      onChange={(e) => setCurrentPw(e.target.value)}
                    />
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="ch-new">New password</FieldLabel>
                      <Input
                        id="ch-new"
                        type="password"
                        value={newPw}
                        onChange={(e) => setNewPw(e.target.value)}
                        placeholder="12 to 128 characters"
                      />
                      {changeErr && (
                        <FieldDescription>
                          <Text tone="destructive" size="xs" render={<span />}>
                            {changeErr}
                          </Text>
                        </FieldDescription>
                      )}
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="ch-confirm">Confirm new password</FieldLabel>
                      <Input
                        id="ch-confirm"
                        type="password"
                        value={confirmNewPw}
                        onChange={(e) => setConfirmNewPw(e.target.value)}
                      />
                      {changeMismatch && (
                        <FieldDescription>
                          <Text tone="destructive" size="xs" render={<span />}>
                            Passwords do not match.
                          </Text>
                        </FieldDescription>
                      )}
                    </Field>
                  </div>
                </FieldGroup>
                <div className="flex justify-end">
                  <Button
                    variant="outline"
                    disabled={
                      !currentPw ||
                      newPw.length < 12 ||
                      Boolean(changeErr) ||
                      newPw !== confirmNewPw
                    }
                    onClick={() => {
                      setCurrentPw("");
                      setNewPw("");
                      setConfirmNewPw("");
                      toast.success("Password updated");
                    }}
                  >
                    Update password
                  </Button>
                </div>
              </Card>
            </Section>

            {allowSelfDelete && (
              <Section title="Danger zone">
                <Card className="border-destructive/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <Text size="sm" tone="foreground">
                        Delete {address}
                      </Text>
                      <Text variant="caption">
                        Permanently removes your mail account and every stored message.
                      </Text>
                    </div>
                    <Button variant="destructive" onClick={() => setDeleteDialogOpen(true)}>
                      Delete mail account
                    </Button>
                  </div>
                </Card>
              </Section>
            )}
          </>
        )}
      </main>

      {/* Quiet prototype state controls for Variant M (flows + self-delete toggle) */}
      <footer className="border-t border-border bg-card/50 px-4 py-3 pb-16">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-4">
          <SegmentedControl
            aria-label="Preview state"
            value={mode === "setup-password" ? "setup-confirm" : mode}
            onValueChange={(v) => {
              setDeleted(false);
              setMode(v as "home" | "sign-in" | "setup-confirm");
            }}
            options={[
              { value: "home", label: "Account" },
              { value: "sign-in", label: "Sign in" },
              { value: "setup-confirm", label: "Setup link" },
            ]}
          />
          <label className="flex items-center gap-2">
            <Text variant="caption">Self-delete</Text>
            <Switch
              aria-label="Allow self-delete"
              checked={allowSelfDelete}
              onCheckedChange={setAllowSelfDelete}
            />
          </label>
        </div>
      </footer>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent confirmText={address}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {address}?</AlertDialogTitle>
            <AlertDialogDescription>
              Your mail account, credentials and every stored message will be removed permanently.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogConfirmField />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDeleted(true);
                toast.success(`Deleted ${address}`);
              }}
            >
              Delete mail account
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Root Prototype Component (state, dialogs, command palette)
// ---------------------------------------------------------------------------

function ConsolePolishPrototype() {
  const { variant, org: searchOrg, screen: searchScreen } = Route.useSearch();
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState<OrgData[]>(INITIAL_ORGS);
  const resolvedOrg = useMemo(() => {
    if (searchOrg) {
      const match = orgs.find((o) => o.slug === searchOrg || o.id === searchOrg);
      if (match) return match;
    }
    return orgs[0]!;
  }, [orgs, searchOrg]);

  const [scopeId, setScopeId] = useState<string>(resolvedOrg.scopes[0]?.id ?? "");
  const [screen, setScreen] = useState<ScreenKey>(() => {
    if (searchScreen) return searchScreen;
    return resolvedOrg.scopes.length === 1 ? "accounts" : "overview";
  });
  const [selectedDomainName, setSelectedDomainName] = useState<string | null>(null);
  const [checkingDomain, setCheckingDomain] = useState<string | null>(null);

  // Sync scope and default screen when `?org=` changes
  useEffect(() => {
    if (!resolvedOrg.scopes.some((s) => s.id === scopeId)) {
      const first = resolvedOrg.scopes[0];
      setScopeId(first?.id ?? "");
      setSelectedDomainName(first?.domains[0]?.name ?? null);
    }
    if (resolvedOrg.scopes.length === 1 && screen === "overview") {
      setScreen("accounts");
    }
  }, [resolvedOrg, scopeId, screen]);

  useEffect(() => {
    if (searchScreen) setScreen(searchScreen);
  }, [searchScreen]);

  // Dialog state
  const [commandOpen, setCommandOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgDomain, setNewOrgDomain] = useState("");

  const [addDomainMode, setAddDomainMode] = useState<
    null | { kind: "new-scope" } | { kind: "add-to-scope"; scopeId: string }
  >(null);
  const [addDomainInput, setAddDomainInput] = useState("");

  const [createAcctScopeId, setCreateAcctScopeId] = useState<string | null>(null);
  const [newAcctLocal, setNewAcctLocal] = useState("");
  const [newAcctDomain, setNewAcctDomain] = useState("");
  const [newAcctQuotaMb, setNewAcctQuotaMb] = useState("");
  const [newAcctWithLink, setNewAcctWithLink] = useState(false);
  const [newAcctEmail, setNewAcctEmail] = useState("");

  const [credentialsOnce, setCredentialsOnce] = useState<{
    address: string;
    password: string;
    setupLink: string | null;
    emailedTo: string | null;
    title: string;
  } | null>(null);

  const [statsTarget, setStatsTarget] = useState<{ scopeId: string; address: string } | null>(null);
  const [quotaTarget, setQuotaTarget] = useState<{ scopeId: string; address: string } | null>(null);
  const [quotaInput, setQuotaInput] = useState("");

  const [resetPwTarget, setResetPwTarget] = useState<{ scopeId: string; address: string } | null>(
    null,
  );
  const [resetWithLink, setResetWithLink] = useState(false);

  const [issueLinkTarget, setIssueLinkTarget] = useState<{
    scopeId: string;
    address: string;
  } | null>(null);
  const [issueLinkEmail, setIssueLinkEmail] = useState("");
  const [issuedLinkResult, setIssuedLinkResult] = useState<{
    address: string;
    url: string;
    emailedTo: string | null;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<
    | null
    | { kind: "account"; scopeId: string; address: string }
    | { kind: "domain"; scopeId: string; domainName: string }
    | { kind: "scope"; scopeId: string; primaryDomain: string }
  >(null);

  const scope = useMemo(
    () => resolvedOrg.scopes.find((s) => s.id === scopeId) ?? resolvedOrg.scopes[0] ?? null,
    [resolvedOrg, scopeId],
  );
  const isSingleScope = resolvedOrg.scopes.length === 1;

  const selectedDomain = useMemo(() => {
    if (!scope) return null;
    if (selectedDomainName) {
      return scope.domains.find((d) => d.name === selectedDomainName) ?? scope.domains[0] ?? null;
    }
    return scope.domains[0] ?? null;
  }, [scope, selectedDomainName]);

  const anyDialogOpen = Boolean(
    commandOpen ||
      createOrgOpen ||
      addDomainMode ||
      createAcctScopeId ||
      credentialsOnce ||
      statsTarget ||
      quotaTarget ||
      resetPwTarget ||
      issueLinkTarget ||
      issuedLinkResult ||
      deleteTarget,
  );

  const setScreenAndSync = (next: ScreenKey) => {
    setScreen(next);
    void navigate({
      to: ".",
      search: (prev: object) => ({ ...prev, screen: next }),
      replace: true,
    });
  };

  // Global ⌘K / Ctrl+K shortcut
  useEffect(() => {
    if (variant === "M") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [variant]);

  const selectOrg = (orgSlug: string) => {
    const target = orgs.find((o) => o.slug === orgSlug);
    if (!target) return;
    const firstScope = target.scopes[0];
    setScopeId(firstScope?.id ?? "");
    setSelectedDomainName(firstScope?.domains[0]?.name ?? null);
    const nextScreen: ScreenKey = target.scopes.length === 1 ? "accounts" : "overview";
    setScreen(nextScreen);
    void navigate({
      to: ".",
      search: (prev: object) => ({ ...prev, org: target.slug, screen: nextScreen }),
      replace: true,
    });
  };

  const handleCheckDomainRecords = (targetScopeId: string, domainName: string) => {
    setCheckingDomain(domainName);
    setTimeout(() => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                scopes: o.scopes.map((sc) =>
                  sc.id !== targetScopeId
                    ? sc
                    : {
                        ...sc,
                        domains: sc.domains.map((dom) => {
                          if (dom.name !== domainName) return dom;
                          const wasPending = dom.pending;
                          const nextRecords: DnsRecordData[] = dom.records.map((r) => {
                            if (r.kind === "ownership" && r.result !== "passes") {
                              return {
                                ...r,
                                found: r.expected,
                                result: "passes",
                                checkedAt: "just now",
                                note: undefined,
                              };
                            }
                            if (r.kind === "dkim" && r.result === "unknown") {
                              return {
                                ...r,
                                found: r.expected,
                                result: "passes",
                                checkedAt: "just now",
                                note: undefined,
                              };
                            }
                            return { ...r, checkedAt: "just now" };
                          });
                          if (wasPending && !nextRecords.some((r) => r.kind === "dkim")) {
                            nextRecords.push(makeDkimRecord(dom.name, "haku1", "passes"));
                          }
                          return { ...dom, pending: false, records: nextRecords };
                        }),
                      },
                ),
              },
        ),
      );
      setCheckingDomain(null);
      toast.success(`Checked records for ${domainName}`);
    }, 650);
  };

  const handleAddDomainSubmit = () => {
    const clean = addDomainInput
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (!clean || !clean.includes(".")) {
      toast.error("Enter a valid domain name such as example.org.");
      return;
    }
    const alreadyExists = orgs.some((o) =>
      o.scopes.some((sc) => sc.domains.some((d) => d.name === clean)),
    );
    if (alreadyExists) {
      toast.error(`${clean} is already in use.`);
      return;
    }

    const token = generateToken();
    const newDomainObj: DomainData = {
      name: clean,
      isPrimary: addDomainMode?.kind === "new-scope",
      pending: true,
      records: [
        {
          id: `own-${clean}`,
          kind: "ownership",
          label: "Ownership TXT",
          type: "TXT",
          name: `_haku.${clean}`,
          expected: `haku-verification=${token}`,
          found: null,
          result: "missing",
          checkedAt: "just now",
          note: "Publish this TXT record to verify ownership.",
        },
        {
          id: `mx-${clean}`,
          kind: "mx",
          label: "MX",
          type: "MX",
          name: clean,
          expected: `10 ${EDGE_HOST}`,
          found: null,
          result: "missing",
          checkedAt: "just now",
        },
      ],
    };

    if (addDomainMode?.kind === "new-scope") {
      const newScId = `sc-${Date.now()}`;
      const newScope: MailScopeData = {
        id: newScId,
        slug: slugify(clean),
        displayName: clean,
        primaryDomain: clean,
        quotaGb: 10,
        usedGb: 0,
        defaultAccountQuotaMb: 2048,
        billingManaged: false,
        allowSelfDelete: false,
        domains: [newDomainObj],
        accounts: [],
      };
      setOrgs((prev) =>
        prev.map((o) => (o.id === resolvedOrg.id ? { ...o, scopes: [...o.scopes, newScope] } : o)),
      );
      setAddDomainMode(null);
      setAddDomainInput("");
      setScopeId(newScId);
      setSelectedDomainName(clean);
      setScreenAndSync("domain-detail");
      toast.success(`Added ${clean}`);
    } else if (addDomainMode?.kind === "add-to-scope") {
      const targetScId = addDomainMode.scopeId;
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                scopes: o.scopes.map((sc) =>
                  sc.id !== targetScId ? sc : { ...sc, domains: [...sc.domains, newDomainObj] },
                ),
              },
        ),
      );
      setAddDomainMode(null);
      setAddDomainInput("");
      setSelectedDomainName(clean);
      setScreenAndSync("domain-detail");
      toast.success(`Added ${clean}`);
    }
  };

  const handleCreateAccountSubmit = () => {
    if (!createAcctScopeId) return;
    const sc = resolvedOrg.scopes.find((s) => s.id === createAcctScopeId);
    if (!sc) return;
    const local = newAcctLocal.trim().toLowerCase();
    const dom = newAcctDomain || sc.domains.find((d) => !d.pending)?.name;
    if (!local || !dom) {
      toast.error("Enter a local part and choose a domain.");
      return;
    }
    const address = `${local}@${dom}`;
    if (sc.accounts.some((a) => a.address === address)) {
      toast.error(`${address} already exists.`);
      return;
    }
    const parsedQuota = newAcctQuotaMb.trim() ? Number.parseInt(newAcctQuotaMb.trim(), 10) : null;
    const password = generatePassword();
    const setupLink = newAcctWithLink
      ? `https://console.haku.example/mail-account/setup/${generateToken()}`
      : null;

    const newAccount: MailAccountData = {
      address,
      domain: dom,
      usedMb: 0,
      quotaMb: parsedQuota && Number.isFinite(parsedQuota) ? parsedQuota : null,
      lastSignIn: "never",
      createdAt: "17 Dec 2026",
      received7d: 0,
      sent7d: 0,
      trend7d: [0, 0, 0, 0, 0, 0, 0],
      setupLinkExpiresAt: setupLink ? "24 Dec 2026" : null,
    };

    setOrgs((prev) =>
      prev.map((o) =>
        o.id !== resolvedOrg.id
          ? o
          : {
              ...o,
              scopes: o.scopes.map((item) =>
                item.id !== createAcctScopeId
                  ? item
                  : {
                      ...item,
                      accounts: [...item.accounts, newAccount].sort((a, b) =>
                        a.address.localeCompare(b.address),
                      ),
                    },
              ),
            },
      ),
    );

    const emailedTo = newAcctWithLink && newAcctEmail.trim() ? newAcctEmail.trim() : null;
    setCreateAcctScopeId(null);
    setNewAcctLocal("");
    setNewAcctQuotaMb("");
    setNewAcctEmail("");
    setCredentialsOnce({
      title: "Mail account created",
      address,
      password,
      setupLink,
      emailedTo,
    });
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === "account") {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                scopes: o.scopes.map((sc) =>
                  sc.id !== deleteTarget.scopeId
                    ? sc
                    : {
                        ...sc,
                        accounts: sc.accounts.filter((a) => a.address !== deleteTarget.address),
                      },
                ),
              },
        ),
      );
      toast.success(`Deleted ${deleteTarget.address}`);
    } else if (deleteTarget.kind === "domain") {
      const targetSc = resolvedOrg.scopes.find((s) => s.id === deleteTarget.scopeId);
      const deletingLastDomain = targetSc && targetSc.domains.length <= 1;
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                scopes: deletingLastDomain
                  ? o.scopes.filter((sc) => sc.id !== deleteTarget.scopeId)
                  : o.scopes.map((sc) =>
                      sc.id !== deleteTarget.scopeId
                        ? sc
                        : {
                            ...sc,
                            domains: sc.domains.filter((d) => d.name !== deleteTarget.domainName),
                          },
                    ),
              },
        ),
      );
      setScreenAndSync(deletingLastDomain ? "overview" : "domains");
      toast.success(`Deleted ${deleteTarget.domainName}`);
    } else if (deleteTarget.kind === "scope") {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : { ...o, scopes: o.scopes.filter((sc) => sc.id !== deleteTarget.scopeId) },
        ),
      );
      setScreenAndSync("overview");
      toast.success(`Deleted ${deleteTarget.primaryDomain}`);
    }
    setDeleteTarget(null);
  };

  const ctx: ConsoleCtx = {
    orgs,
    org: resolvedOrg,
    scope,
    screen,
    selectedDomain,
    isSingleScope,
    checkingDomain,
    selectOrg,
    goOverview: () => setScreenAndSync(isSingleScope ? "accounts" : "overview"),
    goScopeSection: (targetScopeId, section) => {
      setScopeId(targetScopeId);
      setScreenAndSync(section);
    },
    goDomainDetail: (targetScopeId, domainName) => {
      setScopeId(targetScopeId);
      setSelectedDomainName(domainName);
      setScreenAndSync("domain-detail");
    },
    openAddDomain: (mode) => {
      setAddDomainInput("");
      setAddDomainMode(mode);
    },
    openCreateAccount: (scId) => {
      const sc = resolvedOrg.scopes.find((s) => s.id === scId);
      setNewAcctDomain(sc?.domains.find((d) => !d.pending)?.name ?? "");
      setNewAcctLocal("");
      setNewAcctQuotaMb("");
      setNewAcctWithLink(false);
      setNewAcctEmail("");
      setCreateAcctScopeId(scId);
    },
    openAccountStats: (scId, address) => setStatsTarget({ scopeId: scId, address }),
    openAccountQuota: (scId, address) => {
      const sc = resolvedOrg.scopes.find((s) => s.id === scId);
      const acc = sc?.accounts.find((a) => a.address === address);
      setQuotaInput(acc?.quotaMb == null ? "" : String(acc.quotaMb));
      setQuotaTarget({ scopeId: scId, address });
    },
    openResetPassword: (scId, address) => {
      setResetWithLink(false);
      setResetPwTarget({ scopeId: scId, address });
    },
    openIssueSetupLink: (scId, address) => {
      setIssueLinkEmail("");
      setIssueLinkTarget({ scopeId: scId, address });
    },
    openDeleteAccount: (scId, address) =>
      setDeleteTarget({ kind: "account", scopeId: scId, address }),
    openDeleteDomain: (scId, domainName) =>
      setDeleteTarget({ kind: "domain", scopeId: scId, domainName }),
    openDeleteScope: (scId) => {
      const sc = resolvedOrg.scopes.find((s) => s.id === scId);
      if (sc) setDeleteTarget({ kind: "scope", scopeId: scId, primaryDomain: sc.primaryDomain });
    },
    openCommandPalette: () => setCommandOpen(true),
    openCreateOrg: () => {
      setNewOrgName("");
      setNewOrgDomain("");
      setCreateOrgOpen(true);
    },
    checkDomainRecords: handleCheckDomainRecords,
    makePrimaryDomain: (scId, domainName) => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                scopes: o.scopes.map((sc) =>
                  sc.id !== scId
                    ? sc
                    : {
                        ...sc,
                        primaryDomain: domainName,
                        domains: sc.domains.map((d) => ({
                          ...d,
                          isPrimary: d.name === domainName,
                        })),
                      },
                ),
              },
        ),
      );
      toast.success(`${domainName} is now the primary domain`);
    },
    updateScopeSettings: (scId, patch) => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                scopes: o.scopes.map((sc) => (sc.id === scId ? { ...sc, ...patch } : sc)),
              },
        ),
      );
      toast.success("Settings saved");
    },
  };

  const createAcctScope = createAcctScopeId
    ? resolvedOrg.scopes.find((s) => s.id === createAcctScopeId) ?? null
    : null;
  const createAcctAdmitted = createAcctScope?.domains.filter((d) => !d.pending) ?? [];

  const statsScope = statsTarget
    ? resolvedOrg.scopes.find((s) => s.id === statsTarget.scopeId) ?? null
    : null;
  const statsAccount = statsTarget
    ? statsScope?.accounts.find((a) => a.address === statsTarget.address) ?? null
    : null;

  const quotaScope = quotaTarget
    ? resolvedOrg.scopes.find((s) => s.id === quotaTarget.scopeId) ?? null
    : null;

  return (
    <>
      <Toaster theme="dark" />

      {variant === "M" ? (
        <VariantMMailAccountPage />
      ) : (
        <VariantAConsole ctx={ctx} dialogOpen={anyDialogOpen} />
      )}

      {/* Command Palette (⌘K) */}
      {variant === "A" && (
        <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
          <CommandInput placeholder="Search domains, mail accounts or actions" />
          <CommandList>
            <CommandEmpty>Nothing matches.</CommandEmpty>
            <CommandGroup heading="Actions">
              {scope && scope.domains.some((d) => !d.pending) && (
                <CommandItem
                  onSelect={() => {
                    setCommandOpen(false);
                    ctx.openCreateAccount(scope.id);
                  }}
                >
                  <Glyph name="plus" />
                  Create mail account on {scope.primaryDomain}
                </CommandItem>
              )}
              <CommandItem
                onSelect={() => {
                  setCommandOpen(false);
                  ctx.openAddDomain({ kind: "new-scope" });
                }}
              >
                <Glyph name="globe" />
                Add domain
              </CommandItem>
            </CommandGroup>

            <CommandGroup heading={resolvedOrg.name}>
              {!isSingleScope && (
                <CommandItem
                  onSelect={() => {
                    setCommandOpen(false);
                    ctx.goOverview();
                  }}
                >
                  <Glyph name="grid" />
                  Overview
                </CommandItem>
              )}
              {resolvedOrg.scopes.map((sc) => (
                <Fragment key={sc.id}>
                  <CommandItem
                    onSelect={() => {
                      setCommandOpen(false);
                      ctx.goScopeSection(sc.id, "accounts");
                    }}
                  >
                    <StatusGlyph state={scopeStatus(sc).state} />
                    {sc.primaryDomain} · Mail accounts
                  </CommandItem>
                  <CommandItem
                    onSelect={() => {
                      setCommandOpen(false);
                      ctx.goScopeSection(sc.id, "domains");
                    }}
                  >
                    <Glyph name="globe" />
                    {sc.primaryDomain} · Domains
                  </CommandItem>
                  <CommandItem
                    onSelect={() => {
                      setCommandOpen(false);
                      ctx.goScopeSection(sc.id, "settings");
                    }}
                  >
                    <Glyph name="settings" />
                    {sc.primaryDomain} · Settings
                  </CommandItem>
                </Fragment>
              ))}
            </CommandGroup>

            <CommandGroup heading="Organizations">
              {orgs.map((o) => (
                <CommandItem
                  key={o.id}
                  onSelect={() => {
                    setCommandOpen(false);
                    ctx.selectOrg(o.slug);
                  }}
                >
                  <Glyph name="home" />
                  {o.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          <CommandFooter>
            <span>
              <Kbd>↑ ↓</Kbd>{" "}
              <Text render={<span />} size="xs" tone="muted">
                move
              </Text>
            </span>
            <span>
              <Kbd>enter</Kbd>{" "}
              <Text render={<span />} size="xs" tone="muted">
                open
              </Text>
            </span>
            <span>
              <Kbd>esc</Kbd>{" "}
              <Text render={<span />} size="xs" tone="muted">
                close
              </Text>
            </span>
          </CommandFooter>
        </CommandDialog>
      )}

      {/* Add Domain Dialog */}
      <Dialog open={addDomainMode !== null} onOpenChange={(o) => !o && setAddDomainMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add domain</DialogTitle>
            <DialogDescription>
              {addDomainMode?.kind === "add-to-scope"
                ? `Shares mail accounts and storage with ${scope?.primaryDomain}.`
                : "Starts as a pending domain until its ownership TXT record passes."}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="proto-add-domain">Domain</FieldLabel>
              <Input
                id="proto-add-domain"
                value={addDomainInput}
                onChange={(e) => setAddDomainInput(e.target.value)}
                placeholder="example.org"
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleAddDomainSubmit();
                }}
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddDomainMode(null)}>
              Cancel
            </Button>
            <Button onClick={handleAddDomainSubmit}>Add domain</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Organization Dialog */}
      <Dialog open={createOrgOpen} onOpenChange={setCreateOrgOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create organization</DialogTitle>
            <DialogDescription>
              Creates an organization with its first pending domain.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-org-name">Organization name</FieldLabel>
              <Input
                id="new-org-name"
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="Wayfinder Co"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-org-domain">Primary domain</FieldLabel>
              <Input
                id="new-org-domain"
                value={newOrgDomain}
                onChange={(e) => setNewOrgDomain(e.target.value)}
                placeholder="wayfinder.co"
              />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOrgOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                const name = newOrgName.trim();
                const dom = newOrgDomain.trim().toLowerCase();
                if (!name || !dom.includes(".")) {
                  toast.error("Enter an organization name and a valid domain.");
                  return;
                }
                const orgSlug = slugify(name);
                const newOrgId = `org-${Date.now()}`;
                const newScId = `sc-${Date.now()}`;
                const created: OrgData = {
                  id: newOrgId,
                  slug: orgSlug,
                  name,
                  ownerEmail: resolvedOrg.ownerEmail,
                  scopes: [
                    {
                      id: newScId,
                      slug: slugify(dom),
                      displayName: dom,
                      primaryDomain: dom,
                      quotaGb: 10,
                      usedGb: 0,
                      defaultAccountQuotaMb: 2048,
                      billingManaged: false,
                      allowSelfDelete: false,
                      domains: [
                        {
                          name: dom,
                          isPrimary: true,
                          pending: true,
                          records: [
                            {
                              id: `own-${dom}`,
                              kind: "ownership",
                              label: "Ownership TXT",
                              type: "TXT",
                              name: `_haku.${dom}`,
                              expected: `haku-verification=${generateToken()}`,
                              found: null,
                              result: "missing",
                              checkedAt: "just now",
                            },
                            {
                              id: `mx-${dom}`,
                              kind: "mx",
                              label: "MX",
                              type: "MX",
                              name: dom,
                              expected: `10 ${EDGE_HOST}`,
                              found: null,
                              result: "missing",
                              checkedAt: "just now",
                            },
                          ],
                        },
                      ],
                      accounts: [],
                    },
                  ],
                };
                setOrgs((prev) => [...prev, created]);
                setScopeId(newScId);
                setSelectedDomainName(dom);
                setCreateOrgOpen(false);
                setScreen("domain-detail");
                void navigate({
                  to: ".",
                  search: (prev: object) => ({
                    ...prev,
                    org: orgSlug,
                    screen: "domain-detail" as const,
                  }),
                  replace: true,
                });
                toast.success(`Created ${name}`);
              }}
            >
              Create organization
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Mail Account Dialog */}
      <Dialog
        open={createAcctScopeId !== null}
        onOpenChange={(o) => !o && setCreateAcctScopeId(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create mail account</DialogTitle>
            <DialogDescription>
              Generates a password shown once.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="new-acct-local">Address</FieldLabel>
              <div className="flex items-center gap-2">
                <Input
                  id="new-acct-local"
                  value={newAcctLocal}
                  onChange={(e) => setNewAcctLocal(e.target.value)}
                  placeholder="alex"
                  className="flex-1"
                />
                <Text variant="muted" size="sm" render={<span />}>
                  @
                </Text>
                {createAcctAdmitted.length === 1 ? (
                  <Text
                    render={<span className="border border-border bg-muted/40 px-3 py-1.5" />}
                    size="xs"
                    tone="foreground"
                  >
                    {createAcctAdmitted[0]!.name}
                  </Text>
                ) : (
                  <Select value={newAcctDomain} onValueChange={(v) => setNewAcctDomain(v ?? "")}>
                    <SelectTrigger className="w-48" aria-label="Domain">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {createAcctAdmitted.map((d) => (
                        <SelectItem key={d.name} value={d.name}>
                          {d.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </Field>

            <Field>
              <FieldLabel htmlFor="new-acct-quota">Storage quota (MB, optional)</FieldLabel>
              <Input
                id="new-acct-quota"
                inputMode="numeric"
                value={newAcctQuotaMb}
                onChange={(e) => setNewAcctQuotaMb(e.target.value)}
                placeholder={`${createAcctScope?.defaultAccountQuotaMb ?? 2048} (default)`}
              />
            </Field>

            <Field orientation="horizontal">
              <Checkbox
                id="new-acct-link"
                checked={newAcctWithLink}
                onCheckedChange={(c) => setNewAcctWithLink(c === true)}
              />
              <FieldLabel htmlFor="new-acct-link">Also create a setup link</FieldLabel>
            </Field>

            {newAcctWithLink && (
              <Field>
                <FieldLabel htmlFor="new-acct-email">Email setup link to (optional)</FieldLabel>
                <Input
                  id="new-acct-email"
                  type="email"
                  value={newAcctEmail}
                  onChange={(e) => setNewAcctEmail(e.target.value)}
                  placeholder="person@example.com"
                />
                <FieldDescription>Sent once and not stored.</FieldDescription>
              </Field>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateAcctScopeId(null)}>
              Cancel
            </Button>
            <Button disabled={!newAcctLocal.trim()} onClick={handleCreateAccountSubmit}>
              Create mail account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* One-time Credentials Dialog — closes ONLY via Done */}
      <Dialog
        open={credentialsOnce !== null}
        onOpenChange={() => {
          /* Closes only through Done per architecture.md */
        }}
      >
        <DialogContent showCloseButton={false} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{credentialsOnce?.title}</DialogTitle>
            <DialogDescription>
              Save these credentials now. The generated password cannot be shown again.
            </DialogDescription>
          </DialogHeader>
          {credentialsOnce && (
            <div className="flex flex-col gap-4">
              <CopyField label="Mail account" value={credentialsOnce.address} />
              <CopyField label="Password (shown once)" secret value={credentialsOnce.password} />
              {credentialsOnce.setupLink && (
                <div className="flex flex-col gap-1.5">
                  <CopyField
                    label="Mail account setup link (7 days, single use)"
                    value={credentialsOnce.setupLink}
                  />
                  {credentialsOnce.emailedTo && (
                    <Text variant="caption" tone="success">
                      Emailed to {credentialsOnce.emailedTo}.
                    </Text>
                  )}
                </div>
              )}
              <div className="border border-border bg-muted/30 p-3">
                <Text variant="caption" render={<p />}>
                  Host: <Text variant="code">{EDGE_HOST}</Text> · IMAP 993 (TLS) · SMTP 465 (TLS) /
                  587 (STARTTLS) · JMAP https://{EDGE_HOST}/jmap
                </Text>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setCredentialsOnce(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mail Account Statistics Dialog */}
      <Dialog open={statsAccount !== null} onOpenChange={(o) => !o && setStatsTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{statsAccount?.address}</DialogTitle>
            <DialogDescription>
              Created {statsAccount?.createdAt} · Last sign-in {statsAccount?.lastSignIn}
            </DialogDescription>
          </DialogHeader>
          {statsAccount && statsScope && (
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard
                label="Received (7d)"
                value={statsAccount.received7d}
                trend={statsAccount.trend7d}
                trendLabel="Received over 7 days"
              />
              <StatCard label="Sent (7d)" value={statsAccount.sent7d} />
              <StatCard
                label="Storage"
                value={formatMb(statsAccount.usedMb)}
                description={`of ${formatMb(statsAccount.quotaMb ?? statsScope.defaultAccountQuotaMb)}`}
              />
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatsTarget(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Change Storage Quota Dialog */}
      <Dialog open={quotaTarget !== null} onOpenChange={(o) => !o && setQuotaTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Storage quota</DialogTitle>
            <DialogDescription>{quotaTarget?.address}</DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="acct-quota-mb">Storage quota (MB)</FieldLabel>
            <Input
              id="acct-quota-mb"
              inputMode="numeric"
              value={quotaInput}
              onChange={(e) => setQuotaInput(e.target.value)}
              placeholder={`${quotaScope?.defaultAccountQuotaMb ?? 2048} (default)`}
            />
            <FieldDescription>
              Leave blank to use the default ({formatMb(quotaScope?.defaultAccountQuotaMb ?? 2048)}
              ).
            </FieldDescription>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setQuotaTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!quotaTarget) return;
                const trimmed = quotaInput.trim();
                let nextQuota: number | null = null;
                if (trimmed !== "") {
                  const parsed = Number.parseInt(trimmed, 10);
                  if (!Number.isFinite(parsed) || parsed < 64) {
                    toast.error("Enter at least 64 MB, or leave blank for default.");
                    return;
                  }
                  nextQuota = parsed;
                }
                setOrgs((prev) =>
                  prev.map((o) =>
                    o.id !== resolvedOrg.id
                      ? o
                      : {
                          ...o,
                          scopes: o.scopes.map((sc) =>
                            sc.id !== quotaTarget.scopeId
                              ? sc
                              : {
                                  ...sc,
                                  accounts: sc.accounts.map((a) =>
                                    a.address === quotaTarget.address
                                      ? { ...a, quotaMb: nextQuota }
                                      : a,
                                  ),
                                },
                          ),
                        },
                  ),
                );
                toast.success(`Updated quota for ${quotaTarget.address}`);
                setQuotaTarget(null);
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog open={resetPwTarget !== null} onOpenChange={(o) => !o && setResetPwTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password for {resetPwTarget?.address}?</DialogTitle>
            <DialogDescription>
              Generates a new password immediately. Mail clients will need the new password.
            </DialogDescription>
          </DialogHeader>
          <Field orientation="horizontal">
            <Checkbox
              id="reset-link"
              checked={resetWithLink}
              onCheckedChange={(c) => setResetWithLink(c === true)}
            />
            <FieldLabel htmlFor="reset-link">Also create a setup link</FieldLabel>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetPwTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!resetPwTarget) return;
                const { address } = resetPwTarget;
                setResetPwTarget(null);
                setCredentialsOnce({
                  title: "Password reset",
                  address,
                  password: generatePassword(),
                  setupLink: resetWithLink
                    ? `https://console.haku.example/mail-account/setup/${generateToken()}`
                    : null,
                  emailedTo: null,
                });
              }}
            >
              Reset password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Setup Link Dialog */}
      <Dialog open={issueLinkTarget !== null} onOpenChange={(o) => !o && setIssueLinkTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create mail account setup link</DialogTitle>
            <DialogDescription>
              Lets {issueLinkTarget?.address} choose a password. Valid for 7 days, single use, and
              cancels any earlier link.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="issue-link-email">Email link to (optional)</FieldLabel>
            <Input
              id="issue-link-email"
              type="email"
              value={issueLinkEmail}
              onChange={(e) => setIssueLinkEmail(e.target.value)}
              placeholder="person@example.com"
            />
            <FieldDescription>Sent once and not stored.</FieldDescription>
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIssueLinkTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!issueLinkTarget) return;
                const url = `https://console.haku.example/mail-account/setup/${generateToken()}`;
                setOrgs((prev) =>
                  prev.map((o) =>
                    o.id !== resolvedOrg.id
                      ? o
                      : {
                          ...o,
                          scopes: o.scopes.map((sc) =>
                            sc.id !== issueLinkTarget.scopeId
                              ? sc
                              : {
                                  ...sc,
                                  accounts: sc.accounts.map((a) =>
                                    a.address === issueLinkTarget.address
                                      ? { ...a, setupLinkExpiresAt: "24 Dec 2026" }
                                      : a,
                                  ),
                                },
                          ),
                        },
                  ),
                );
                setIssuedLinkResult({
                  address: issueLinkTarget.address,
                  url,
                  emailedTo: issueLinkEmail.trim() || null,
                });
                setIssueLinkTarget(null);
              }}
            >
              Create setup link
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Show Issued Setup Link Once */}
      <Dialog
        open={issuedLinkResult !== null}
        onOpenChange={(o) => !o && setIssuedLinkResult(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mail account setup link</DialogTitle>
            <DialogDescription>
              Shown once for {issuedLinkResult?.address}. Expires in 7 days.
            </DialogDescription>
          </DialogHeader>
          {issuedLinkResult && (
            <div className="flex flex-col gap-3">
              <CopyField label="Setup link" value={issuedLinkResult.url} />
              {issuedLinkResult.emailedTo && (
                <Text variant="caption" tone="success">
                  Emailed to {issuedLinkResult.emailedTo}.
                </Text>
              )}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setIssuedLinkResult(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Destructive AlertDialog with typed confirmation */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent
          confirmText={
            deleteTarget === null
              ? ""
              : deleteTarget.kind === "account"
                ? deleteTarget.address
                : deleteTarget.kind === "domain"
                  ? deleteTarget.domainName
                  : deleteTarget.primaryDomain
          }
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleteTarget?.kind === "account"
                ? `Delete ${deleteTarget.address}?`
                : deleteTarget?.kind === "domain"
                  ? `Delete ${deleteTarget.domainName}?`
                  : `Delete ${deleteTarget?.primaryDomain}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.kind === "account"
                ? "The mail account, credentials and every stored message will be permanently deleted."
                : deleteTarget?.kind === "domain"
                  ? "Removes the domain and its DNS routing. This cannot be undone."
                  : "Permanently deletes its domains, mail accounts and every stored message."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogConfirmField />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmDelete}>
              {deleteTarget?.kind === "account"
                ? "Delete mail account"
                : deleteTarget?.kind === "domain"
                  ? "Delete domain"
                  : `Delete ${deleteTarget?.primaryDomain}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PrototypeSwitcher variants={VARIANTS} current={variant} />
    </>
  );
}
