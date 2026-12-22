// PROTOTYPE (#273): Variant 1: one sidebar button per mail server (its Primary Domain), upper tabs for its sections. Throwaway; never merge to main.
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
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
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
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { HARBOR_GROUPS } from "./nav-flat";
import { ApiKeysPage } from "./pages/api-keys";
import { DeploymentSettingsPage } from "./pages/deployment-settings";
import { LogsPage } from "./pages/logs";
import { MetricsPage } from "./pages/metrics";
import { SendingPage } from "./pages/sending";
import type { PageDomain } from "./pages/types";
import { UsersPage } from "./pages/users";
import { WebhooksPage } from "./pages/webhooks";

// ---------------------------------------------------------------------------
// Search params & screen encoding
// ---------------------------------------------------------------------------

type TabKey = "accounts" | "domains" | "sending" | "metrics" | "logs" | "settings";
type OrgPageKey = "api-keys" | "webhooks" | "users" | "settings";

type ScreenTarget =
  | { kind: "domain"; domain: string | null; tab: TabKey }
  | { kind: "org"; page: OrgPageKey }
  | { kind: "deployment" };

const TAB_ITEMS: readonly { key: TabKey; label: string }[] = [
  { key: "accounts", label: "Mail accounts" },
  { key: "domains", label: "Domains" },
  { key: "sending", label: "Sending" },
  { key: "metrics", label: "Metrics" },
  { key: "logs", label: "Logs" },
  { key: "settings", label: "Settings" },
];

const TAB_KEYS = new Set<string>(TAB_ITEMS.map((t) => t.key));

const ORG_PAGES: readonly { key: OrgPageKey; label: string; title: string }[] = [
  { key: "api-keys", label: "API keys", title: "API keys" },
  { key: "webhooks", label: "Webhooks", title: "Webhooks" },
  { key: "users", label: "Users", title: "Users" },
  { key: "settings", label: "Settings", title: "Organization settings" },
];

const ORG_PAGE_KEYS = new Set<string>(ORG_PAGES.map((p) => p.key));

const ADMIN_EMAIL = "ada@northwind.io";

interface NavTabsSearch {
  org?: string | undefined;
  screen?: string | undefined;
}

function parseScreenParam(raw: string | undefined): ScreenTarget {
  if (!raw) return { kind: "domain", domain: null, tab: "accounts" };
  if (raw === "deployment") return { kind: "deployment" };
  if (raw.startsWith("org:")) {
    const page = raw.slice(4);
    if (ORG_PAGE_KEYS.has(page)) {
      return { kind: "org", page: page as OrgPageKey };
    }
  }
  if (TAB_KEYS.has(raw)) {
    return { kind: "domain", domain: null, tab: raw as TabKey };
  }
  const idx = raw.lastIndexOf(":");
  if (idx > 0) {
    const domain = raw.slice(0, idx);
    const maybeTab = raw.slice(idx + 1);
    if (TAB_KEYS.has(maybeTab)) {
      return { kind: "domain", domain, tab: maybeTab as TabKey };
    }
  }
  return { kind: "domain", domain: raw, tab: "accounts" };
}

function encodeScreenTarget(target: ScreenTarget): string | undefined {
  if (target.kind === "deployment") return "deployment";
  if (target.kind === "org") return `org:${target.page}`;
  if (!target.domain) return undefined;
  return `${target.domain}:${target.tab}`;
}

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

/** One isolated mail scope (never called "Instance" or "mail server" in the UI; named by its Primary Domain). */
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

function makeDkimRecord(
  domain: string,
  selector: string,
  result: RecordCheckResult,
): DnsRecordData {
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
    id: "org-harbor",
    slug: "harbor",
    name: "Harbor Agency",
    ownerEmail: "marta@harbor.agency",
    scopes: HARBOR_GROUPS,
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
  {
    id: "org-wayfinder",
    slug: "wayfinder",
    name: "Wayfinder Co",
    ownerEmail: "ops@wayfinder.example",
    scopes: [],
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

function scopeAttention(scope: MailScopeData): { state: StatusState; label: string } | null {
  const primary = scope.domains.find((d) => d.isPrimary) ?? scope.domains[0];
  if (!primary) return null;
  if (primary.pending) return { state: "warning", label: "Pending domain" };
  if (scope.domains.some((d) => d.pending)) return { state: "warning", label: "Pending domain" };
  if (scope.domains.some((d) => d.records.some((r) => r.result === "missing"))) {
    return { state: "error", label: "Records missing" };
  }
  if (
    scope.domains.some((d) =>
      d.records.some((r) => r.result === "mismatched" || r.result === "unknown"),
    )
  ) {
    return { state: "warning", label: "Record check warning" };
  }
  return null;
}

function domainSetupStep(domain: DomainData): number {
  if (!domain.pending) return 3;
  const own = domain.records.find((r) => r.kind === "ownership");
  if (own?.result === "passes") return 3;
  return 1;
}

function scopeToPageDomain(scope: MailScopeData): PageDomain {
  return {
    primaryDomain: scope.primaryDomain,
    linkedDomains: scope.domains.filter((d) => !d.isPrimary).map((d) => d.name),
    accounts: scope.accounts.map((a) => a.address),
  };
}

// ---------------------------------------------------------------------------
// Shared layout primitives
// ---------------------------------------------------------------------------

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
  screen: ScreenTarget;
  scope: MailScopeData | null;
  tab: TabKey;
  checkingDomain: string | null;
  lastLinkedDomain: string | null;
  selectOrg: (orgSlug: string) => void;
  selectScope: (scopeId: string, overrideTab?: TabKey) => void;
  selectOrgPage: (page: OrgPageKey) => void;
  selectDeploymentSettings: () => void;
  setTab: (tab: TabKey) => void;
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
  updateOrgSettings: (orgId: string, patch: { name: string; slug: string }) => void;
  signOut: () => void;
}

// ---------------------------------------------------------------------------
// Tab Panels
// ---------------------------------------------------------------------------

function MailAccountsTab({ ctx, scope }: { ctx: ConsoleCtx; scope: MailScopeData }) {
  const [prefix, setPrefix] = useState("");
  const [domainFilter, setDomainFilter] = useState("all");

  const admittedDomains = scope.domains.filter((d) => !d.pending);
  const filtered = scope.accounts.filter((a) => {
    const matchesPrefix =
      prefix.trim() === "" || a.address.toLowerCase().startsWith(prefix.trim().toLowerCase());
    const matchesDomain = domainFilter === "all" || a.domain === domainFilter;
    return matchesPrefix && matchesDomain;
  });

  const isFiltered = prefix.trim() !== "" || domainFilter !== "all";

  if (admittedDomains.length === 0) {
    return (
      <Empty className="border border-dashed border-border p-10">
        <EmptyArt variant="domains" />
        <EmptyHeader>
          <EmptyTitle>Verify {scope.primaryDomain} first</EmptyTitle>
          <EmptyDescription>
            Publish the ownership TXT record before creating mail accounts.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => ctx.setTab("domains")}>View required records</Button>
        </EmptyContent>
      </Empty>
    );
  }

  if (scope.accounts.length === 0) {
    return (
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
    );
  }

  return (
    <div className="flex flex-col gap-6">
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
          <Select value={domainFilter} onValueChange={(v) => setDomainFilter(v ?? "all")}>
            <SelectTrigger className="w-48" aria-label="Filter by domain">
              <SelectValue>{domainFilter === "all" ? "All domains" : domainFilter}</SelectValue>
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
                    {acc.setupLinkExpiresAt && <Badge variant="outline">Setup link</Badge>}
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
                      <DropdownMenuItem onClick={() => ctx.openAccountStats(scope.id, acc.address)}>
                        Statistics
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => ctx.openAccountQuota(scope.id, acc.address)}>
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
    </div>
  );
}

function DomainRecordsList({
  domain,
  isChecking,
}: {
  domain: DomainData;
  isChecking: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {isChecking && (
        <ProgressBar label={`Running record checks for ${domain.name}`} value={null} color="var(--foreground)" />
      )}

      {domain.pending && (
        <Steps current={domainSetupStep(domain)} aria-label={`Verification for ${domain.name}`}>
          <Step label="Add domain" />
          <Step label="Publish records" />
          <Step label="Verify ownership" />
          <Step label="Ready" />
        </Steps>
      )}

      <div className="flex flex-col gap-3">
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
    </div>
  );
}

function DomainsTab({ ctx, scope }: { ctx: ConsoleCtx; scope: MailScopeData }) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    let anyAttention = false;
    for (const dom of scope.domains) {
      if (domainStatus(dom).state !== "success") {
        initial[dom.name] = true;
        anyAttention = true;
      }
    }
    if (!anyAttention && scope.domains[0]) {
      initial[scope.domains[0].name] = true;
    }
    return initial;
  });

  // Single-domain case: show Required Records directly in place without extra collapse chrome.
  if (scope.domains.length === 1) {
    const domain = scope.domains[0]!;
    const st = domainStatus(domain);
    const isChecking = ctx.checkingDomain === domain.name;
    const passing = domain.records.filter((r) => r.result === "passes").length;

    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border border-border bg-card px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <StatusMark state={isChecking ? "loading" : st.state}>
              {isChecking ? "Checking" : st.label}
            </StatusMark>
            <Text variant="caption" numeric>
              {passing} of {domain.records.length} required records passing
            </Text>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={isChecking}
            onClick={() => ctx.checkDomainRecords(scope.id, domain.name)}
          >
            <Glyph name="refresh" data-icon="inline-start" />
            {isChecking ? "Checking…" : "Check now"}
          </Button>
        </div>

        <DomainRecordsList domain={domain} isChecking={isChecking} />
      </div>
    );
  }

  // Multi-domain case: each domain shows its status and actions, expanding its DNS records in place.
  return (
    <div className="flex flex-col gap-4">
      <Text variant="caption" render={<p />}>
        Linked domains share mail accounts and storage with {scope.primaryDomain}.
      </Text>

      <div className="flex flex-col gap-3">
        {scope.domains.map((dom) => {
          const st = domainStatus(dom);
          const isChecking = ctx.checkingDomain === dom.name;
          const isOpen = expanded[dom.name] ?? dom.name === ctx.lastLinkedDomain;
          const passing = dom.records.filter((r) => r.result === "passes").length;
          const accountsOnDomain = scope.accounts.filter((a) => a.domain === dom.name).length;
          const canDelete = !dom.isPrimary && accountsOnDomain === 0;

          return (
            <Collapsible
              key={dom.name}
              open={isOpen}
              onOpenChange={(next) => setExpanded((prev) => ({ ...prev, [dom.name]: next }))}
              className="border border-border bg-card"
            >
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring">
                  <Text render={<span className="inline-flex shrink-0" />} size="xs" tone="muted">
                    <Glyph name={isOpen ? "chevron-down" : "caret-right"} />
                  </Text>
                  <Text render={<span className="truncate" />} size="sm" tone="foreground">
                    {dom.name}
                  </Text>
                  {dom.isPrimary && <Badge variant="secondary">Primary</Badge>}
                  {dom.pending && <Badge variant="outline">Pending domain</Badge>}
                  <StatusMark state={isChecking ? "loading" : st.state}>
                    {isChecking ? "Checking" : st.label}
                  </StatusMark>
                  <Text variant="caption" numeric className="hidden sm:inline">
                    {passing}/{dom.records.length}
                  </Text>
                </CollapsibleTrigger>

                <div className="flex flex-wrap items-center gap-2">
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
                    disabled={isChecking}
                    onClick={() => ctx.checkDomainRecords(scope.id, dom.name)}
                  >
                    <Glyph name="refresh" data-icon="inline-start" />
                    {isChecking ? "Checking…" : "Check now"}
                  </Button>
                  {!dom.isPrimary && (
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={!canDelete}
                      onClick={() => ctx.openDeleteDomain(scope.id, dom.name)}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </div>

              <CollapsibleContent className="border-t border-border bg-background px-4 py-4">
                <div className="flex flex-col gap-4">
                  <DomainRecordsList domain={dom} isChecking={isChecking} />
                  {!dom.isPrimary && accountsOnDomain > 0 && (
                    <Text variant="caption" tone="muted" render={<p />}>
                      To delete {dom.name}, remove its {accountsOnDomain} mail{" "}
                      {accountsOnDomain === 1 ? "account" : "accounts"} first.
                    </Text>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>
          );
        })}
      </div>
    </div>
  );
}

function SettingsTab({ ctx, scope }: { ctx: ConsoleCtx; scope: MailScopeData }) {
  const [name, setName] = useState(scope.displayName);
  const [slug, setSlug] = useState(scope.slug);
  const [quotaGb, setQuotaGb] = useState(String(scope.quotaGb));
  const [defaultMb, setDefaultMb] = useState(String(scope.defaultAccountQuotaMb));

  const slugChanged = slug.trim() !== scope.slug;

  return (
    <div className="flex flex-col gap-8">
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

function OrgSettingsView({ ctx }: { ctx: ConsoleCtx }) {
  const [name, setName] = useState(ctx.org.name);
  const [slug, setSlug] = useState(ctx.org.slug);

  const slugChanged = slug.trim() !== ctx.org.slug;

  return (
    <div className="flex flex-col gap-8">
      <SettingsGroup title="Identity" hint="Used in URLs, the management API and the CLI.">
        <Card className="gap-4 px-4 py-4">
          <Field>
            <FieldLabel htmlFor="org-name">Name</FieldLabel>
            <Input id="org-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="org-slug">Slug</FieldLabel>
            <Input
              id="org-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
            />
            <FieldDescription>/{slug || ctx.org.slug}</FieldDescription>
          </Field>
          {slugChanged && (
            <Alert variant="warning">
              <AlertTitle>Changing the slug breaks existing links</AlertTitle>
              <AlertDescription>
                Old slugs are not redirected. Links, scripts and CLI commands using {ctx.org.slug}{" "}
                will stop working.
              </AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end">
            <Button
              variant="outline"
              onClick={() => {
                if (!name.trim()) {
                  toast.error("Organization name cannot be empty.");
                  return;
                }
                if (!slug.trim()) {
                  toast.error("Slug cannot be empty.");
                  return;
                }
                ctx.updateOrgSettings(ctx.org.id, {
                  name: name.trim(),
                  slug: slug.trim(),
                });
              }}
            >
              Save
            </Button>
          </div>
        </Card>
      </SettingsGroup>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Console Shell (flat domain sidebar + upper tabs)
// ---------------------------------------------------------------------------

function SidebarDomainButton({
  scope,
  active,
  onSelect,
}: {
  scope: MailScopeData;
  active: boolean;
  onSelect: () => void;
}) {
  const { setOpenMobile } = useSidebar();
  const attention = scopeAttention(scope);

  return (
    <SidebarMenuButton
      isActive={active}
      onClick={() => {
        onSelect();
        setOpenMobile(false);
      }}
    >
      <Text
        render={<span className="min-w-0 flex-1 truncate" />}
        size="xs"
        tone={active ? "foreground" : "muted"}
      >
        {scope.primaryDomain}
      </Text>
      {attention && (
        <>
          <StatusGlyph state={attention.state} className="ml-auto" />
          <span className="sr-only"> — {attention.label}</span>
        </>
      )}
    </SidebarMenuButton>
  );
}

function SidebarNavButton({
  label,
  active,
  onSelect,
}: {
  label: string;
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
      <Text
        render={<span className="min-w-0 flex-1 truncate" />}
        size="xs"
        tone={active ? "foreground" : "muted"}
      >
        {label}
      </Text>
    </SidebarMenuButton>
  );
}

function SidebarUserMenu({
  email,
  deploymentActive,
  onOpenDeployment,
  onSignOut,
}: {
  email: string;
  deploymentActive: boolean;
  onOpenDeployment: () => void;
  onSignOut: () => void;
}) {
  const { setOpenMobile } = useSidebar();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarMenuButton
            size="lg"
            isActive={deploymentActive}
            className="border-t border-sidebar-border px-2 pt-3"
          />
        }
      >
        <Text
          render={
            <span className="grid size-7 shrink-0 place-items-center border border-input bg-muted/40" />
          }
          size="xs"
          tone="foreground"
        >
          {email.charAt(0).toUpperCase()}
        </Text>
        <span className="flex min-w-0 flex-1 flex-col text-left">
          <Text render={<span className="truncate" />} size="xs" tone="foreground">
            {email}
          </Text>
          <Text variant="caption" render={<span className="truncate" />}>
            Administrator
          </Text>
        </span>
        <Text render={<span className="inline-flex shrink-0" />} size="xs" tone="muted">
          <Glyph name="chevrons-vertical" />
        </Text>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Administrator</DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => {
              onOpenDeployment();
              setOpenMobile(false);
            }}
          >
            <Glyph name="settings" />
            <span>Deployment settings</span>
            {deploymentActive && <Glyph name="check" className="ml-auto" />}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onSignOut}>
          <span>Sign out</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ConsoleShell({ ctx }: { ctx: ConsoleCtx }) {
  const [domainFilter, setDomainFilter] = useState<{ orgId: string; query: string }>({
    orgId: ctx.org.id,
    query: "",
  });
  const domainQuery = domainFilter.orgId === ctx.org.id ? domainFilter.query : "";
  const setDomainQuery = (query: string) => setDomainFilter({ orgId: ctx.org.id, query });
  const currentScope = ctx.screen.kind === "domain" ? ctx.scope : null;
  const admittedDomains = currentScope ? currentScope.domains.filter((d) => !d.pending) : [];
  const currentPrimary = currentScope?.domains.find((d) => d.isPrimary) ?? currentScope?.domains[0];
  const currentAttention = currentScope ? scopeAttention(currentScope) : null;

  const showDomainFilter = ctx.org.scopes.length > 6;
  const trimmedDomainQuery = domainQuery.trim().toLowerCase();
  const visibleScopes = useMemo(() => {
    if (!trimmedDomainQuery) return ctx.org.scopes;
    return ctx.org.scopes.filter(
      (sc) =>
        sc.primaryDomain.toLowerCase().includes(trimmedDomainQuery) ||
        sc.domains.some((d) => d.name.toLowerCase().includes(trimmedDomainQuery)),
    );
  }, [ctx.org.scopes, trimmedDomainQuery]);

  const orgPageDomains = useMemo(() => ctx.org.scopes.map(scopeToPageDomain), [ctx.org.scopes]);
  const currentScopeDomains = useMemo(
    () => (currentScope ? [scopeToPageDomain(currentScope)] : []),
    [currentScope],
  );

  const activeOrgPageKey = ctx.screen.kind === "org" ? ctx.screen.page : null;
  const activeOrgPage = activeOrgPageKey
    ? (ORG_PAGES.find((p) => p.key === activeOrgPageKey) ?? null)
    : null;

  const mobileTitle =
    ctx.screen.kind === "deployment"
      ? "Deployment settings"
      : activeOrgPage
        ? activeOrgPage.title
        : (currentScope?.primaryDomain ?? ctx.org.name);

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
          <SidebarGroup className="gap-2">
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
          </SidebarGroup>

          <SidebarGroup className="gap-2">
            <SidebarGroupLabel>Domains</SidebarGroupLabel>

            {showDomainFilter && (
              <div className="px-1">
                <Input
                  value={domainQuery}
                  onChange={(e) => setDomainQuery(e.target.value)}
                  placeholder="Filter domains"
                  aria-label="Filter domains"
                  className="h-7"
                />
              </div>
            )}

            {ctx.org.scopes.length === 0 ? (
              <div className="px-2 py-2">
                <Text variant="caption">No domains yet</Text>
              </div>
            ) : visibleScopes.length === 0 ? (
              <div className="flex items-center justify-between gap-2 px-2 py-2">
                <Text variant="caption">No domains match.</Text>
                <Button variant="outline" size="sm" onClick={() => setDomainQuery("")}>
                  Clear
                </Button>
              </div>
            ) : (
              <nav
                aria-label="Domains"
                className={showDomainFilter ? "max-h-64 overflow-y-auto" : undefined}
              >
                <SidebarMenu className="gap-0.5">
                  {visibleScopes.map((sc) => (
                    <SidebarMenuItem key={sc.id}>
                      <SidebarDomainButton
                        scope={sc}
                        active={ctx.screen.kind === "domain" && currentScope?.id === sc.id}
                        onSelect={() => ctx.selectScope(sc.id)}
                      />
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </nav>
            )}

            <div className="pt-1">
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start"
                onClick={() => ctx.openAddDomain({ kind: "new-scope" })}
              >
                <Glyph name="plus" data-icon="inline-start" />
                Add domain
              </Button>
            </div>
          </SidebarGroup>

          <SidebarSeparator />

          <SidebarGroup className="gap-1">
            <SidebarGroupLabel>Organization</SidebarGroupLabel>
            <nav aria-label="Organization">
              <SidebarMenu className="gap-0.5">
                {ORG_PAGES.map((item) => (
                  <SidebarMenuItem key={item.key}>
                    <SidebarNavButton
                      label={item.label}
                      active={ctx.screen.kind === "org" && ctx.screen.page === item.key}
                      onSelect={() => ctx.selectOrgPage(item.key)}
                    />
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </nav>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="p-3">
          <SidebarUserMenu
            email={ADMIN_EMAIL}
            deploymentActive={ctx.screen.kind === "deployment"}
            onOpenDeployment={ctx.selectDeploymentSettings}
            onSignOut={ctx.signOut}
          />
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0">
        <div className="flex h-12 items-center gap-3 border-b border-border px-4 md:hidden">
          <SidebarTrigger />
          <Text render={<span className="truncate" />} size="xs" tone="foreground">
            {mobileTitle}
          </Text>
        </div>

        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 pb-16 md:px-10 md:py-8">
          {ctx.screen.kind === "deployment" ? (
            <>
              <PageHeader>
                <PageHeaderRow>
                  <PageHeaderTitle>Deployment settings</PageHeaderTitle>
                </PageHeaderRow>
              </PageHeader>
              <DeploymentSettingsPage />
            </>
          ) : ctx.screen.kind === "org" && activeOrgPage ? (
            <>
              <PageHeader>
                <PageHeaderRow>
                  <PageHeaderTitle>{activeOrgPage.title}</PageHeaderTitle>
                </PageHeaderRow>
              </PageHeader>
              {ctx.screen.page === "api-keys" && (
                <ApiKeysPage
                  key={ctx.org.id}
                  organizationName={ctx.org.name}
                  domains={orgPageDomains}
                />
              )}
              {ctx.screen.page === "webhooks" && (
                <WebhooksPage
                  key={ctx.org.id}
                  organizationName={ctx.org.name}
                  domains={orgPageDomains}
                />
              )}
              {ctx.screen.page === "users" && (
                <UsersPage
                  key={ctx.org.id}
                  organizationName={ctx.org.name}
                  domains={orgPageDomains}
                />
              )}
              {ctx.screen.page === "settings" && <OrgSettingsView key={ctx.org.id} ctx={ctx} />}
            </>
          ) : !currentScope ? (
            <div className="flex flex-col gap-8">
              <PageHeader>
                <PageHeaderRow>
                  <PageHeaderTitle>{ctx.org.name}</PageHeaderTitle>
                </PageHeaderRow>
              </PageHeader>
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
            </div>
          ) : (
            <>
              <PageHeader>
                <PageHeaderRow>
                  <div className="flex min-w-0 flex-wrap items-center gap-3">
                    <PageHeaderTitle className="truncate">
                      {currentScope.primaryDomain}
                    </PageHeaderTitle>
                    {currentPrimary?.pending && <Badge variant="outline">Pending domain</Badge>}
                  </div>

                  {ctx.tab === "accounts" &&
                    admittedDomains.length > 0 &&
                    currentScope.accounts.length > 0 && (
                      <PageHeaderActions>
                        <Button onClick={() => ctx.openCreateAccount(currentScope.id)}>
                          <Glyph name="plus" data-icon="inline-start" />
                          Create mail account
                        </Button>
                      </PageHeaderActions>
                    )}

                  {ctx.tab === "domains" && (
                    <PageHeaderActions>
                      <Button
                        variant="outline"
                        onClick={() =>
                          ctx.openAddDomain({ kind: "add-to-scope", scopeId: currentScope.id })
                        }
                      >
                        <Glyph name="plus" data-icon="inline-start" />
                        Link domain
                      </Button>
                    </PageHeaderActions>
                  )}
                </PageHeaderRow>
              </PageHeader>

              <Tabs
                value={ctx.tab}
                onValueChange={(value) => {
                  if (typeof value === "string" && TAB_KEYS.has(value)) {
                    ctx.setTab(value as TabKey);
                  }
                }}
              >
                <div
                  ref={(node) => {
                    const selected = node?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
                    if (node && selected) node.scrollLeft = selected.offsetLeft - 48;
                  }}
                  className="-mx-4 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0"
                >
                  <TabsList className="w-max min-w-full justify-start">
                    <TabsTrigger value="accounts" className="flex-none">
                      Mail accounts
                    </TabsTrigger>
                    <TabsTrigger value="domains" className="flex-none">
                      <span>Domains</span>
                      {currentAttention && <StatusGlyph state={currentAttention.state} />}
                    </TabsTrigger>
                    <TabsTrigger value="sending" className="flex-none">
                      Sending
                    </TabsTrigger>
                    <TabsTrigger value="metrics" className="flex-none">
                      Metrics
                    </TabsTrigger>
                    <TabsTrigger value="logs" className="flex-none">
                      Logs
                    </TabsTrigger>
                    <TabsTrigger value="settings" className="flex-none">
                      Settings
                    </TabsTrigger>
                  </TabsList>
                </div>

                <TabsContent value="accounts" className="pt-6">
                  <MailAccountsTab key={currentScope.id} ctx={ctx} scope={currentScope} />
                </TabsContent>

                <TabsContent value="domains" className="pt-6">
                  <DomainsTab key={currentScope.id} ctx={ctx} scope={currentScope} />
                </TabsContent>

                <TabsContent value="sending" className="pt-6">
                  <SendingPage key={currentScope.id} domains={currentScopeDomains} />
                </TabsContent>

                <TabsContent value="metrics" className="pt-6">
                  <MetricsPage key={currentScope.id} domains={currentScopeDomains} />
                </TabsContent>

                <TabsContent value="logs" className="pt-6">
                  <LogsPage key={currentScope.id} domains={currentScopeDomains} />
                </TabsContent>

                <TabsContent value="settings" className="pt-6">
                  <SettingsTab key={currentScope.id} ctx={ctx} scope={currentScope} />
                </TabsContent>
              </Tabs>
            </>
          )}
        </div>
      </SidebarInset>
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Root Prototype Component (state, dialogs, command palette)
// ---------------------------------------------------------------------------

export function NavTabsPrototype() {
  const { org: searchOrg, screen: searchScreen } = useSearch({ strict: false }) as NavTabsSearch;
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState<OrgData[]>(INITIAL_ORGS);
  const resolvedOrg = useMemo(() => {
    if (searchOrg) {
      const match = orgs.find((o) => o.slug === searchOrg || o.id === searchOrg);
      if (match) return match;
    }
    return orgs[0]!;
  }, [orgs, searchOrg]);

  const screen = parseScreenParam(searchScreen);
  const [lastDomainTab, setLastDomainTab] = useState<TabKey>(
    screen.kind === "domain" ? screen.tab : "accounts",
  );
  const tab: TabKey = screen.kind === "domain" ? screen.tab : lastDomainTab;

  const scope = useMemo(() => {
    if (screen.kind === "domain" && screen.domain) {
      const match = resolvedOrg.scopes.find(
        (s) => s.primaryDomain === screen.domain || s.slug === screen.domain,
      );
      if (match) return match;
    }
    return resolvedOrg.scopes[0] ?? null;
  }, [resolvedOrg, screen]);

  const [checkingDomain, setCheckingDomain] = useState<string | null>(null);
  const [lastLinkedDomain, setLastLinkedDomain] = useState<string | null>(null);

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

  const syncScreen = (nextTarget: ScreenTarget, nextOrgSlug?: string) => {
    const encoded = encodeScreenTarget(nextTarget);
    void navigate({
      to: ".",
      search: (prev: object) => ({
        ...prev,
        ...(nextOrgSlug !== undefined ? { org: nextOrgSlug } : {}),
        screen: encoded,
      }),
      replace: true,
    });
  };

  // Global ⌘K / Ctrl+K shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const selectOrg = (orgSlug: string) => {
    const target = orgs.find((o) => o.slug === orgSlug);
    if (!target) return;
    const firstScope = target.scopes[0] ?? null;
    if (screen.kind === "org") {
      syncScreen({ kind: "org", page: screen.page }, target.slug);
      return;
    }
    syncScreen(
      { kind: "domain", domain: firstScope?.primaryDomain ?? null, tab: "accounts" },
      target.slug,
    );
  };

  const selectScope = (targetScopeId: string, overrideTab?: TabKey) => {
    const target = resolvedOrg.scopes.find((s) => s.id === targetScopeId);
    if (!target) return;
    const nextTab = overrideTab ?? tab;
    setLastDomainTab(nextTab);
    syncScreen({ kind: "domain", domain: target.primaryDomain, tab: nextTab });
  };

  const selectOrgPage = (page: OrgPageKey) => {
    syncScreen({ kind: "org", page });
  };

  const selectDeploymentSettings = () => {
    syncScreen({ kind: "deployment" });
  };

  const setTab = (nextTab: TabKey) => {
    setLastDomainTab(nextTab);
    syncScreen({ kind: "domain", domain: scope?.primaryDomain ?? null, tab: nextTab });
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
      syncScreen({ kind: "domain", domain: clean, tab: "domains" });
      toast.success(`Added ${clean}`);
    } else if (addDomainMode?.kind === "add-to-scope") {
      const targetScId = addDomainMode.scopeId;
      const targetScope = resolvedOrg.scopes.find((s) => s.id === targetScId);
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
      setLastLinkedDomain(clean);
      if (targetScope) {
        syncScreen({ kind: "domain", domain: targetScope.primaryDomain, tab: "domains" });
      }
      toast.success(`Linked ${clean}`);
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
      createdAt: "18 Dec 2026",
      received7d: 0,
      sent7d: 0,
      trend7d: [0, 0, 0, 0, 0, 0, 0],
      setupLinkExpiresAt: setupLink ? "25 Dec 2026" : null,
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
                        domains: sc.domains.filter((d) => d.name !== deleteTarget.domainName),
                      },
                ),
              },
        ),
      );
      toast.success(`Deleted ${deleteTarget.domainName}`);
    } else if (deleteTarget.kind === "scope") {
      const remaining = resolvedOrg.scopes.filter((sc) => sc.id !== deleteTarget.scopeId);
      setOrgs((prev) =>
        prev.map((o) => (o.id !== resolvedOrg.id ? o : { ...o, scopes: remaining })),
      );
      const nextScope = remaining[0] ?? null;
      syncScreen({ kind: "domain", domain: nextScope?.primaryDomain ?? null, tab: "accounts" });
      toast.success(`Deleted ${deleteTarget.primaryDomain}`);
    }
    setDeleteTarget(null);
  };

  const ctx: ConsoleCtx = {
    orgs,
    org: resolvedOrg,
    screen,
    scope,
    tab,
    checkingDomain,
    lastLinkedDomain,
    selectOrg,
    selectScope,
    selectOrgPage,
    selectDeploymentSettings,
    setTab,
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
      if (scope?.id === scId && screen.kind === "domain") {
        syncScreen({ kind: "domain", domain: domainName, tab });
      }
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
    updateOrgSettings: (orgId, patch) => {
      setOrgs((prev) => prev.map((o) => (o.id === orgId ? { ...o, ...patch } : o)));
      if (orgId === resolvedOrg.id && patch.slug !== resolvedOrg.slug) {
        syncScreen(screen, patch.slug);
      }
      toast.success("Organization settings saved");
    },
    signOut: () => {
      toast("Signed out (prototype)");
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

      <ConsoleShell ctx={ctx} />

      {/* Command Palette (⌘K) */}
      <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
        <CommandInput placeholder="Search domains, pages or actions" />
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
            {scope && (
              <CommandItem
                onSelect={() => {
                  setCommandOpen(false);
                  ctx.openAddDomain({ kind: "add-to-scope", scopeId: scope.id });
                }}
              >
                <Glyph name="globe" />
                Link domain to {scope.primaryDomain}
              </CommandItem>
            )}
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.openAddDomain({ kind: "new-scope" });
              }}
            >
              <Glyph name="plus" />
              Add domain
            </CommandItem>
          </CommandGroup>

          {scope && (
            <CommandGroup heading={scope.primaryDomain}>
              {TAB_ITEMS.map((item) => (
                <CommandItem
                  key={item.key}
                  onSelect={() => {
                    setCommandOpen(false);
                    ctx.selectScope(scope.id, item.key);
                  }}
                >
                  <Glyph
                    name={
                      item.key === "accounts"
                        ? "mail"
                        : item.key === "domains"
                          ? "globe"
                          : item.key === "settings"
                            ? "settings"
                            : "grid"
                    }
                  />
                  <span>{item.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {resolvedOrg.scopes.length > 0 && (
            <CommandGroup heading="Domains">
              {resolvedOrg.scopes.map((sc) => {
                const attention = scopeAttention(sc);
                return (
                  <CommandItem
                    key={sc.id}
                    onSelect={() => {
                      setCommandOpen(false);
                      ctx.selectScope(sc.id);
                    }}
                  >
                    {attention ? <StatusGlyph state={attention.state} /> : <Glyph name="globe" />}
                    <span>{sc.primaryDomain}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}

          <CommandGroup heading="Organization">
            {ORG_PAGES.map((item) => (
              <CommandItem
                key={item.key}
                onSelect={() => {
                  setCommandOpen(false);
                  ctx.selectOrgPage(item.key);
                }}
              >
                <Glyph name={item.key === "settings" ? "settings" : "layout"} />
                <span>{item.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandGroup heading="Deployment">
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.selectDeploymentSettings();
              }}
            >
              <Glyph name="settings" />
              <span>Deployment settings</span>
            </CommandItem>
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

      {/* Add / Link Domain Dialog */}
      <Dialog open={addDomainMode !== null} onOpenChange={(o) => !o && setAddDomainMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {addDomainMode?.kind === "add-to-scope" ? "Link domain" : "Add domain"}
            </DialogTitle>
            <DialogDescription>
              {addDomainMode?.kind === "add-to-scope"
                ? `Shares mail accounts and storage with ${scope?.primaryDomain}. Starts as a pending domain until its ownership TXT record passes.`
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
            <Button onClick={handleAddDomainSubmit}>
              {addDomainMode?.kind === "add-to-scope" ? "Link domain" : "Add domain"}
            </Button>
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
                setCreateOrgOpen(false);
                syncScreen({ kind: "domain", domain: dom, tab: "domains" }, orgSlug);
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
            <DialogDescription>Generates a password shown once.</DialogDescription>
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
                                      ? { ...a, setupLinkExpiresAt: "25 Dec 2026" }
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
    </>
  );
}
