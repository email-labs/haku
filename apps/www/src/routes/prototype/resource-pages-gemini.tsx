// PROTOTYPE (#273): Five console navigation models (A-E) plus Mail Account page (M) for single- and multi-domain organizations. Throwaway; never merge to main.
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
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
  SidebarGroupAction,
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
  SidebarTrigger,
  useSidebar,
} from "@haku/ui/components/sidebar";
import { Toaster } from "@haku/ui/components/sonner";
import { Sparkline } from "@haku/ui/components/sparkline";
import { Status } from "@haku/ui/components/status";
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

type VariantKey = "A" | "B" | "C" | "D" | "E" | "M";
type ScreenKey =
  | "org-overview"
  | "accounts"
  | "account-detail"
  | "domains"
  | "domain-detail"
  | "settings";

const VARIANTS: readonly PrototypeVariant[] = [
  { key: "A", name: "Collapsible sidebar" },
  { key: "B", name: "Scope picker + flat sidebar" },
  { key: "C", name: "Overview drill-in + breadcrumbs" },
  { key: "D", name: "Top domain tabs + slim rail" },
  { key: "E", name: "Command-first + quiet canvas" },
  { key: "M", name: "Mail account page" },
];

const VARIANT_KEYS = new Set<string>(VARIANTS.map((v) => v.key));
const SCREEN_KEYS = new Set<string>([
  "org-overview",
  "accounts",
  "account-detail",
  "domains",
  "domain-detail",
  "settings",
]);

interface PrototypeSearch {
  variant: VariantKey;
  screen?: ScreenKey | undefined;
}

export const Route = createFileRoute("/prototype/resource-pages-gemini")({
  validateSearch: (search: Record<string, unknown>): PrototypeSearch => {
    const rawVariant = typeof search.variant === "string" ? search.variant.toUpperCase() : "A";
    const variant: VariantKey = VARIANT_KEYS.has(rawVariant) ? (rawVariant as VariantKey) : "A";
    const rawScreen = typeof search.screen === "string" ? search.screen : undefined;
    const screen =
      rawScreen && SCREEN_KEYS.has(rawScreen) ? (rawScreen as ScreenKey) : undefined;
    return { variant, screen };
  },
  component: ResourcePagesPrototype,
});

// ---------------------------------------------------------------------------
// Domain model & initial fake data (in-memory only)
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
  quotaMb: number | null; // null means uses default
  lastSignIn: string;
  createdAt: string;
  received7d: number;
  sent7d: number;
  trend7d: number[];
  setupLinkExpiresAt: string | null;
}

/** Represents one isolated mail environment (never called "Instance" in UI). */
interface MailSpaceData {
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
  spaces: MailSpaceData[];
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
        ? "DNS lookup timed out at the upstream resolver. Retry in a moment."
        : undefined,
  };
}

const INITIAL_ORGS: OrgData[] = [
  {
    id: "org-northwind",
    slug: "northwind",
    name: "Northwind Labs",
    ownerEmail: "ada@northwind.io",
    spaces: [
      {
        id: "sp-nw-main",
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
                label: "Inbound MX",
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
                label: "Inbound MX",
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
                label: "Inbound MX",
                type: "MX",
                name: "mail.northwind.io",
                expected: `10 ${EDGE_HOST}`,
                found: "10 mx.legacy-provider.net",
                result: "mismatched",
                checkedAt: "4m ago",
                note: "A mismatched MX record shows as a warning and does not block creating mail accounts, though inbound mail will not reach Haku yet.",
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
        ],
      },
      {
        id: "sp-nw-studio",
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
                label: "Inbound MX",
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
        ],
      },
      {
        id: "sp-nw-pending",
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
                note: "Publish this TXT record to verify ownership and admit launch-lab.dev.",
              },
              {
                id: "ll-mx",
                kind: "mx",
                label: "Inbound MX",
                type: "MX",
                name: "launch-lab.dev",
                expected: `10 ${EDGE_HOST}`,
                found: "10 park-mx.registrar.example",
                result: "mismatched",
                checkedAt: "3m ago",
                note: "Point MX to Haku so inbound mail is delivered here.",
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
    spaces: [
      {
        id: "sp-acme-main",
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
                label: "Inbound MX",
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
        ],
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function slugifyDomain(domain: string): string {
  return domain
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
  if (domain.pending) return { state: "warning", label: "Pending verification" };
  const hasMissing = domain.records.some((r) => r.result === "missing");
  const hasMismatch = domain.records.some((r) => r.result === "mismatched");
  const hasUnknown = domain.records.some((r) => r.result === "unknown");
  if (hasMissing) return { state: "error", label: "Records missing" };
  if (hasMismatch) return { state: "warning", label: "MX warning" };
  if (hasUnknown) return { state: "neutral", label: "Check unknown" };
  return { state: "success", label: "Verified" };
}

function spaceStatus(space: MailSpaceData): { state: StatusState; label: string } {
  const primary = space.domains.find((d) => d.isPrimary) ?? space.domains[0];
  if (!primary) return { state: "neutral", label: "No domain" };
  if (primary.pending) return { state: "warning", label: "Pending" };
  if (space.domains.some((d) => d.pending)) return { state: "warning", label: "Pending domain" };
  if (space.domains.some((d) => d.records.some((r) => r.result === "missing"))) {
    return { state: "error", label: "Action needed" };
  }
  if (
    space.domains.some((d) =>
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
// Shared UI primitives (strictly @haku/ui)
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
  hint: string;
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
          <Text variant="caption" render={<p />}>
            {hint}
          </Text>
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

/** Fake browser address bar displaying ADR 0020 slug URLs. */
function SlugAddressBar({
  path,
  extra,
}: {
  path: string;
  extra?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/30 px-4 py-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <Text variant="caption" tone="muted" render={<span className="shrink-0" />}>
          URL
        </Text>
        <Text
          variant="code"
          render={<code className="truncate border border-border bg-background px-2 py-0.5" />}
        >
          console.haku.example{path}
        </Text>
      </div>
      {extra}
    </div>
  );
}

/** Searchable Organization Switcher matching architecture.md spec. */
function OrgSwitcher({
  orgs,
  currentOrg,
  onSelectOrg,
  onCreateOrg,
  compact = false,
}: {
  orgs: OrgData[];
  currentOrg: OrgData;
  onSelectOrg: (orgId: string) => void;
  onCreateOrg: () => void;
  compact?: boolean;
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
        render={
          compact ? (
            <Button variant="outline" size="sm" className="gap-2" />
          ) : (
            <SidebarMenuButton size="lg" variant="outline" className="pl-3" />
          )
        }
      >
        {!compact && (
          <Text
            render={
              <span className="grid size-8 shrink-0 place-items-center border border-input bg-muted/40" />
            }
            size="xs"
            tone="foreground"
          >
            {currentOrg.name.charAt(0).toUpperCase()}
          </Text>
        )}
        <span className={cn("flex flex-col text-left", !compact && "min-w-0 flex-1")}>
          <Text render={<span className="truncate" />} size={compact ? "xs" : "sm"} tone="foreground">
            {currentOrg.name}
          </Text>
          {!compact && (
            <Text variant="caption" render={<span className="truncate" />}>
              {currentOrg.spaces.length === 1
                ? currentOrg.spaces[0]?.primaryDomain
                : `${currentOrg.spaces.length} mail domains`}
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
                onClick={() => onSelectOrg(org.id)}
                className="flex items-start justify-between gap-2 py-2"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <Text size="xs" tone="foreground" render={<span className="truncate" />}>
                    {org.name}
                  </Text>
                  <Text variant="caption" render={<span className="truncate" />}>
                    {org.ownerEmail}
                  </Text>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge variant="outline">
                    {org.spaces.length === 1 ? "1 domain" : `${org.spaces.length}`}
                  </Badge>
                  {org.id === currentOrg.id && <Glyph name="check" />}
                </div>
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
  space: MailSpaceData | null;
  screen: ScreenKey;
  selectedDomain: DomainData | null;
  selectedAccount: MailAccountData | null;
  isSingleSpace: boolean;
  checkingDomain: string | null;
  urlPath: string;
  selectOrg: (orgId: string) => void;
  goOrgOverview: () => void;
  goSpaceSection: (spaceId: string, section: "accounts" | "domains" | "settings") => void;
  goDomainDetail: (spaceId: string, domainName: string) => void;
  goAccountDetail: (spaceId: string, address: string) => void;
  openAddDomain: (mode: { kind: "new-space" } | { kind: "add-to-space"; spaceId: string }) => void;
  openCreateAccount: (spaceId: string) => void;
  openResetPassword: (spaceId: string, address: string) => void;
  openIssueSetupLink: (spaceId: string, address: string) => void;
  openDeleteAccount: (spaceId: string, address: string) => void;
  openDeleteDomain: (spaceId: string, domainName: string) => void;
  openDeleteSpace: (spaceId: string) => void;
  openCommandPalette: () => void;
  openCreateOrg: () => void;
  checkDomainRecords: (spaceId: string, domainName: string) => void;
  makePrimaryDomain: (spaceId: string, domainName: string) => void;
  updateAccountQuota: (spaceId: string, address: string, quotaMb: number | null) => void;
  updateSpaceSettings: (
    spaceId: string,
    patch: Partial<
      Pick<
        MailSpaceData,
        "displayName" | "slug" | "quotaGb" | "defaultAccountQuotaMb" | "allowSelfDelete"
      >
    >,
  ) => void;
}

// ---------------------------------------------------------------------------
// Shared Resource Screens
// ---------------------------------------------------------------------------

function OrgOverviewScreen({ ctx }: { ctx: ConsoleCtx }) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const totalAccounts = ctx.org.spaces.reduce((sum, s) => sum + s.accounts.length, 0);
  const totalDomains = ctx.org.spaces.reduce((sum, s) => sum + s.domains.length, 0);
  const pendingCount = ctx.org.spaces.reduce(
    (sum, s) => sum + s.domains.filter((d) => d.pending).length,
    0,
  );
  const totalUsedGb = ctx.org.spaces.reduce((sum, s) => sum + s.usedGb, 0);
  const totalQuotaGb = ctx.org.spaces.reduce((sum, s) => sum + s.quotaGb, 0);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>{ctx.org.name}</PageHeaderTitle>
            <PageHeaderDescription>
              Isolated mail setups in this organization. Each one is named by its primary domain.
            </PageHeaderDescription>
          </div>
          <PageHeaderActions>
            <Button onClick={() => ctx.openAddDomain({ kind: "new-space" })}>
              <Glyph name="plus" data-icon="inline-start" />
              Add a domain
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Mail domains"
          value={totalDomains}
          description={pendingCount > 0 ? `${pendingCount} pending verification` : "All verified"}
          descriptionTone={pendingCount > 0 ? "warning" : "success"}
        />
        <StatCard
          label="Mail accounts"
          value={totalAccounts}
          description={`Across ${ctx.org.spaces.length} ${ctx.org.spaces.length === 1 ? "mail setup" : "mail setups"}`}
        />
        <StatCard
          label="Storage used"
          value={`${totalUsedGb.toFixed(1)} GB`}
          description={`${totalUsedGb.toFixed(1)} of ${totalQuotaGb} GB allocated`}
        >
          <ProgressBar
            label="Organization storage"
            hideLabel
            value={totalUsedGb}
            max={Math.max(1, totalQuotaGb)}
            color="var(--foreground)"
          />
        </StatCard>
      </div>

      {ctx.org.spaces.length === 0 ? (
        <Empty className="border border-dashed border-border p-8">
          <EmptyArt variant="domains" />
          <EmptyHeader>
            <EmptyTitle>No domains yet</EmptyTitle>
            <EmptyDescription>
              Add a domain to start creating mail accounts and receiving mail.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.openAddDomain({ kind: "new-space" })}>
              <Glyph name="plus" data-icon="inline-start" />
              Add a domain
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <Section
          title="Mail setups"
          hint="Select a primary domain to manage its mail accounts, DNS records and settings."
        >
          <Ledger columns="1.4fr 10rem 7rem 9rem 1rem" minWidth="44rem">
            <LedgerHeader>
              <Text render={<span />} size="xs" tone="muted">
                Primary domain
              </Text>
              <Text render={<span />} size="xs" tone="muted">
                Status
              </Text>
              <Text render={<span />} size="xs" tone="muted">
                Accounts
              </Text>
              <Text render={<span />} size="xs" tone="muted">
                Storage
              </Text>
              <span />
            </LedgerHeader>
            {ctx.org.spaces.map((sp, i) => {
              const st = spaceStatus(sp);
              const extraDomains = sp.domains.length - 1;
              return (
                <LedgerRow
                  key={sp.id}
                  selected={i === selectedIdx}
                  onMouseEnter={() => setSelectedIdx(i)}
                  onClick={() => {
                    const primary = sp.domains.find((d) => d.isPrimary);
                    if (primary?.pending) {
                      ctx.goDomainDetail(sp.id, primary.name);
                    } else {
                      ctx.goSpaceSection(sp.id, "accounts");
                    }
                  }}
                >
                  <LedgerCell>
                    <div className="flex items-center gap-2">
                      <Text render={<span className="truncate" />} tone="foreground">
                        {sp.primaryDomain}
                      </Text>
                      {extraDomains > 0 && (
                        <Badge variant="outline">+{extraDomains} domains</Badge>
                      )}
                    </div>
                  </LedgerCell>
                  <LedgerCell>
                    <StatusMark state={st.state}>{st.label}</StatusMark>
                  </LedgerCell>
                  <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
                    {sp.accounts.length}
                  </Text>
                  <LedgerCell>
                    <div className="flex flex-col gap-1">
                      <Text variant="caption" numeric>
                        {sp.usedGb.toFixed(1)} / {sp.quotaGb} GB
                      </Text>
                      <ProgressBar
                        label={`Storage for ${sp.primaryDomain}`}
                        hideLabel
                        value={sp.usedGb}
                        max={sp.quotaGb}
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
        </Section>
      )}
    </div>
  );
}

function MailAccountsScreen({ ctx, space }: { ctx: ConsoleCtx; space: MailSpaceData }) {
  const [prefix, setPrefix] = useState("");
  const [domainFilter, setDomainFilter] = useState("all");
  const [selectedIdx, setSelectedIdx] = useState(0);

  const admittedDomains = space.domains.filter((d) => !d.pending);
  const filtered = space.accounts.filter((a) => {
    const matchesPrefix =
      prefix.trim() === "" || a.address.toLowerCase().startsWith(prefix.trim().toLowerCase());
    const matchesDomain = domainFilter === "all" || a.domain === domainFilter;
    return matchesPrefix && matchesDomain;
  });

  const pendingPrimary = space.domains.find((d) => d.isPrimary && d.pending);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Mail accounts</PageHeaderTitle>
            <PageHeaderDescription>
              Mailboxes for {space.primaryDomain}
              {space.domains.length > 1
                ? ` and ${space.domains.length - 1} shared ${space.domains.length === 2 ? "domain" : "domains"}`
                : ""}
              . Sorted by address.
            </PageHeaderDescription>
          </div>
          <PageHeaderActions>
            <Button
              disabled={admittedDomains.length === 0}
              onClick={() => ctx.openCreateAccount(space.id)}
            >
              <Glyph name="plus" data-icon="inline-start" />
              Create mail account
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      {pendingPrimary && admittedDomains.length === 0 && (
        <Alert variant="warning">
          <AlertTitle>{pendingPrimary.name} is still a pending domain</AlertTitle>
          <AlertDescription>
            Verify its ownership TXT record before creating mail accounts.
          </AlertDescription>
          <AlertAction>
            <Button
              variant="outline"
              size="sm"
              onClick={() => ctx.goDomainDetail(space.id, pendingPrimary.name)}
            >
              Verify domain
            </Button>
          </AlertAction>
        </Alert>
      )}

      {space.accounts.length === 0 ? (
        <Empty className="border border-dashed border-border p-8">
          <EmptyArt variant="mail" />
          <EmptyHeader>
            <EmptyTitle>No mail accounts yet</EmptyTitle>
            <EmptyDescription>
              {admittedDomains.length === 0
                ? `Publish the ownership TXT record for ${space.primaryDomain} first, then create your first mail account.`
                : `Create a mail account to start sending and receiving mail at ${space.primaryDomain}.`}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {admittedDomains.length === 0 ? (
              <Button onClick={() => ctx.goDomainDetail(space.id, space.primaryDomain)}>
                View required records
              </Button>
            ) : (
              <Button onClick={() => ctx.openCreateAccount(space.id)}>Create mail account</Button>
            )}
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
            {space.domains.length > 1 && (
              <Select
                value={domainFilter}
                onValueChange={(v) => setDomainFilter(v ?? "all")}
              >
                <SelectTrigger className="w-52" aria-label="Filter by domain">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All domains ({space.domains.length})</SelectItem>
                  {space.domains.map((d) => (
                    <SelectItem key={d.name} value={d.name}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Text variant="caption" numeric>
              {filtered.length} of {space.accounts.length} shown · 50 per page
            </Text>
          </div>

          {filtered.length === 0 ? (
            <Empty className="border border-dashed border-border p-8">
              <EmptyArt variant="search" />
              <EmptyHeader>
                <EmptyTitle>No mail accounts match</EmptyTitle>
                <EmptyDescription>
                  No address begins with &ldquo;{prefix}&rdquo;. Clear the search to see all{" "}
                  {space.accounts.length} mail accounts.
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
            <Ledger columns="1.4fr 10rem 7rem 3rem" minWidth="42rem">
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
              {filtered.map((acc, i) => {
                const effectiveQuota = acc.quotaMb ?? space.defaultAccountQuotaMb;
                return (
                  <LedgerRow
                    key={acc.address}
                    selected={i === selectedIdx}
                    onMouseEnter={() => setSelectedIdx(i)}
                    onClick={() => ctx.goAccountDetail(space.id, acc.address)}
                  >
                    <LedgerCell>
                      <div className="flex items-center gap-2">
                        <Text render={<span className="truncate" />} tone="foreground">
                          {acc.address}
                        </Text>
                        {acc.setupLinkExpiresAt && (
                          <Badge variant="outline">Setup link active</Badge>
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
                    <LedgerActions onClick={(e) => e.stopPropagation()}>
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
                            onClick={() => ctx.goAccountDetail(space.id, acc.address)}
                          >
                            View details and statistics
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => ctx.openResetPassword(space.id, acc.address)}
                          >
                            Reset password
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => ctx.openIssueSetupLink(space.id, acc.address)}
                          >
                            Create setup link
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => ctx.openDeleteAccount(space.id, acc.address)}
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

function MailAccountDetailScreen({
  ctx,
  space,
  account,
}: {
  ctx: ConsoleCtx;
  space: MailSpaceData;
  account: MailAccountData;
}) {
  const effectiveQuota = account.quotaMb ?? space.defaultAccountQuotaMb;
  const [quotaInput, setQuotaInput] = useState(
    account.quotaMb === null ? "" : String(account.quotaMb),
  );

  useEffect(() => {
    setQuotaInput(account.quotaMb === null ? "" : String(account.quotaMb));
  }, [account.address, account.quotaMb]);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>{account.address}</PageHeaderTitle>
            <PageHeaderDescription>
              Created {account.createdAt} · Last sign-in {account.lastSignIn}
            </PageHeaderDescription>
          </div>
          <PageHeaderActions>
            <Button
              variant="outline"
              onClick={() => ctx.openIssueSetupLink(space.id, account.address)}
            >
              Create setup link
            </Button>
            <Button
              variant="outline"
              onClick={() => ctx.openResetPassword(space.id, account.address)}
            >
              Reset password
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Received (7d)"
          value={account.received7d}
          trend={account.trend7d}
          trendLabel="Messages received over the last 7 days"
        />
        <StatCard
          label="Sent (7d)"
          value={account.sent7d}
          description="Rolling 24h recipient limit: 500"
        />
        <StatCard
          label="Storage used"
          value={formatMb(account.usedMb)}
          description={`${formatMb(account.usedMb)} of ${formatMb(effectiveQuota)}${account.quotaMb === null ? " (default)" : ""}`}
        >
          <ProgressBar
            label="Mail account storage"
            hideLabel
            value={account.usedMb}
            max={effectiveQuota}
            color="var(--foreground)"
          />
        </StatCard>
      </div>

      {account.setupLinkExpiresAt && (
        <Alert variant="info">
          <AlertTitle>Active mail account setup link</AlertTitle>
          <AlertDescription>
            A single-use setup link is waiting to be redeemed (expires {account.setupLinkExpiresAt}
            ). Issuing a new link cancels the earlier one.
          </AlertDescription>
          <AlertAction>
            <Button
              variant="outline"
              size="sm"
              onClick={() => ctx.openIssueSetupLink(space.id, account.address)}
            >
              Replace link
            </Button>
          </AlertAction>
        </Alert>
      )}

      <SettingsGroup
        title="Storage quota"
        hint="Leave blank to inherit the default storage quota for this mail setup."
      >
        <Card className="gap-4 px-4 py-4">
          <Field>
            <FieldLabel htmlFor="acct-quota">Storage quota (MB)</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="acct-quota"
                inputMode="numeric"
                value={quotaInput}
                onChange={(e) => setQuotaInput(e.target.value)}
                placeholder={`${space.defaultAccountQuotaMb} (default)`}
              />
              <Button
                variant="outline"
                onClick={() => {
                  const trimmed = quotaInput.trim();
                  if (trimmed === "") {
                    ctx.updateAccountQuota(space.id, account.address, null);
                    return;
                  }
                  const parsed = Number.parseInt(trimmed, 10);
                  if (!Number.isFinite(parsed) || parsed < 64) {
                    toast.error("Enter a quota of at least 64 MB, or leave blank for default.");
                    return;
                  }
                  ctx.updateAccountQuota(space.id, account.address, parsed);
                }}
              >
                Save quota
              </Button>
            </div>
            <FieldDescription>
              Default is {formatMb(space.defaultAccountQuotaMb)}. Lowering a limit never deletes
              existing mail.
            </FieldDescription>
          </Field>
        </Card>
      </SettingsGroup>

      <SettingsGroup
        title="Mail client settings"
        hint="Shared deployment hostnames for IMAP, SMTP and JMAP."
        divided
      >
        <Card className="gap-4 px-4 py-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <CopyField label="Username" value={account.address} />
            <CopyField label="IMAP / SMTP host" value={EDGE_HOST} />
            <CopyField label="IMAP port (TLS)" value="993" />
            <CopyField label="SMTP port (TLS / STARTTLS)" value="465 / 587" />
          </div>
          <CopyField label="JMAP endpoint" value={`https://${EDGE_HOST}/jmap`} />
        </Card>
      </SettingsGroup>

      <SettingsGroup title="Danger zone" hint="Deleting a mail account removes all its mail." divided>
        <Card className="gap-0 border-destructive/50 py-0">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />}>Delete {account.address}</Text>
              <Text variant="caption">
                Removes the mailbox, credentials and every stored message permanently.
              </Text>
            </div>
            <Button
              variant="destructive"
              onClick={() => ctx.openDeleteAccount(space.id, account.address)}
            >
              Delete mail account
            </Button>
          </div>
        </Card>
      </SettingsGroup>
    </div>
  );
}

function DomainsScreen({ ctx, space }: { ctx: ConsoleCtx; space: MailSpaceData }) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Domains</PageHeaderTitle>
            <PageHeaderDescription>
              Domains verified for {space.primaryDomain}. Open a domain to inspect its required DNS
              records.
            </PageHeaderDescription>
          </div>
          <PageHeaderActions>
            <Button
              variant="outline"
              onClick={() => ctx.goSpaceSection(space.id, "settings")}
            >
              Manage shared domains
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      <Ledger columns="1.4fr 11rem 8rem 1rem" minWidth="40rem">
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
        {space.domains.map((dom, i) => {
          const st = domainStatus(dom);
          const passing = dom.records.filter((r) => r.result === "passes").length;
          return (
            <LedgerRow
              key={dom.name}
              selected={i === selectedIdx}
              onMouseEnter={() => setSelectedIdx(i)}
              onClick={() => ctx.goDomainDetail(space.id, dom.name)}
            >
              <LedgerCell>
                <div className="flex items-center gap-2">
                  <Text render={<span className="truncate" />} tone="foreground">
                    {dom.name}
                  </Text>
                  {dom.isPrimary && <Badge variant="secondary">Primary</Badge>}
                  {dom.pending && <Badge variant="outline">Pending</Badge>}
                </div>
              </LedgerCell>
              <LedgerCell>
                <StatusMark state={st.state}>{st.label}</StatusMark>
              </LedgerCell>
              <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
                {passing} of {dom.records.length} passing
              </Text>
              <Text render={<span className="inline-flex" />} size="sm" tone="muted">
                <Glyph name="caret-right" />
              </Text>
            </LedgerRow>
          );
        })}
      </Ledger>

      <Card className="gap-2 px-4 py-4">
        <Text size="sm" tone="foreground">
          Need a separate mail setup for another domain?
        </Text>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Text variant="caption">
            Adding a new domain at the organization level creates its own isolated storage and mail
            accounts. To share storage and accounts with {space.primaryDomain}, add a secondary
            domain in Settings.
          </Text>
          <Button
            variant="outline"
            size="sm"
            onClick={() => ctx.openAddDomain({ kind: "new-space" })}
          >
            Add a separate domain
          </Button>
        </div>
      </Card>
    </div>
  );
}

function DomainDetailScreen({
  ctx,
  space,
  domain,
}: {
  ctx: ConsoleCtx;
  space: MailSpaceData;
  domain: DomainData;
}) {
  const isChecking = ctx.checkingDomain === domain.name;
  const accountsOnDomain = space.accounts.filter((a) => a.domain === domain.name).length;
  const hasOtherDomains = space.domains.length > 1;
  const canDelete = accountsOnDomain === 0 && (!domain.isPrimary || !hasOtherDomains);
  const deleteBlockReason =
    accountsOnDomain > 0
      ? `Remove its ${accountsOnDomain} mail ${accountsOnDomain === 1 ? "account" : "accounts"} first.`
      : domain.isPrimary && hasOtherDomains
        ? "Make another domain primary in Settings before deleting this one."
        : null;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <PageHeaderTitle>{domain.name}</PageHeaderTitle>
              {domain.isPrimary && <Badge variant="secondary">Primary domain</Badge>}
              {domain.pending && <Status state="warning">Pending domain</Status>}
            </div>
            <PageHeaderDescription>
              Publish these required records at your DNS provider. Checks run when this page opens
              and when you trigger a manual check.
            </PageHeaderDescription>
          </div>
          <PageHeaderActions>
            <Button
              variant="outline"
              disabled={isChecking}
              onClick={() => ctx.checkDomainRecords(space.id, domain.name)}
            >
              <Glyph name="refresh" data-icon="inline-start" />
              {isChecking ? "Checking…" : "Check now"}
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      {isChecking && (
        <ProgressBar label="Running DNS record checks" value={null} color="var(--foreground)" />
      )}

      {domain.pending && (
        <>
          <Steps current={domainSetupStep(domain)} aria-label="Domain verification steps">
            <Step label="Add domain" />
            <Step label="Publish required records" />
            <Step label="Verify ownership" />
            <Step label="Admitted for mail" />
          </Steps>
          <Alert variant="info">
            <AlertTitle>Pending domain awaiting ownership check</AlertTitle>
            <AlertDescription>
              Click Check now to run a fresh lookup. In this prototype, running a check simulates
              finding the ownership TXT record and admitting {domain.name}.
            </AlertDescription>
          </Alert>
        </>
      )}

      <Section
        title="Required records"
        hint="A failing MX check shows as a warning and does not block creating mail accounts."
      >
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
                  <Badge variant="outline">{rec.type}</Badge>
                  <Text size="sm" tone="foreground">
                    {rec.label}
                  </Text>
                  <StatusMark state={state}>{word}</StatusMark>
                  <Text variant="caption" render={<span className="ml-auto" />}>
                    checked {rec.checkedAt}
                  </Text>
                </div>
                <div className="grid gap-4 px-4 py-4 sm:grid-cols-split">
                  <CopyField label="Record name" value={rec.name} />
                  <CopyField label="Expected value" value={rec.expected} />
                </div>
                {rec.result === "mismatched" && rec.found && (
                  <div className="border-t border-border bg-muted/30 px-4 py-3">
                    <Text variant="caption" tone="warning" render={<p />}>
                      Found in DNS: <Text variant="code">{rec.found}</Text>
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
        title="Remove domain"
        hint={
          !hasOtherDomains
            ? "Deleting the last domain removes this mail setup and its storage."
            : "Remove this domain once it has no mail accounts."
        }
        divided
      >
        <Card className="gap-0 border-destructive/40 py-0">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />}>Delete {domain.name}</Text>
              <Text variant="caption" tone={deleteBlockReason ? "warning" : "muted"}>
                {deleteBlockReason ??
                  (!hasOtherDomains
                    ? "This is the only domain here; deleting it removes the entire mail setup."
                    : "No mail accounts use this domain.")}
              </Text>
            </div>
            <Button
              variant="destructive"
              disabled={!canDelete}
              onClick={() => ctx.openDeleteDomain(space.id, domain.name)}
            >
              Delete domain
            </Button>
          </div>
        </Card>
      </SettingsGroup>
    </div>
  );
}

function SpaceSettingsScreen({ ctx, space }: { ctx: ConsoleCtx; space: MailSpaceData }) {
  const [name, setName] = useState(space.displayName);
  const [slug, setSlug] = useState(space.slug);
  const [quotaGb, setQuotaGb] = useState(String(space.quotaGb));
  const [defaultMb, setDefaultMb] = useState(String(space.defaultAccountQuotaMb));

  useEffect(() => {
    setName(space.displayName);
    setSlug(space.slug);
    setQuotaGb(String(space.quotaGb));
    setDefaultMb(String(space.defaultAccountQuotaMb));
  }, [space.id, space.displayName, space.slug, space.quotaGb, space.defaultAccountQuotaMb]);

  const slugChanged = slug.trim() !== space.slug;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Settings</PageHeaderTitle>
            <PageHeaderDescription>
              Configuration, storage quota, shared domains and self-service rules for{" "}
              {space.primaryDomain}.
            </PageHeaderDescription>
          </div>
        </PageHeaderRow>
      </PageHeader>

      <SettingsGroup
        title="Identity"
        hint="Used in URLs, the management API and the CLI."
      >
        <Card className="gap-4 px-4 py-4">
          <Field>
            <FieldLabel htmlFor="sp-name">Label</FieldLabel>
            <Input id="sp-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="sp-slug">Slug</FieldLabel>
            <Input
              id="sp-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
            />
            <FieldDescription>
              URL path: /{ctx.org.slug}/{slug || space.slug}/mail-accounts
            </FieldDescription>
          </Field>
          {slugChanged && (
            <Alert variant="warning">
              <AlertTitle>Changing the slug breaks existing links</AlertTitle>
              <AlertDescription>
                Old slugs are not kept or redirected. Bookmarks, scripts and CLI commands using{" "}
                {space.slug} will stop working.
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
                ctx.updateSpaceSettings(space.id, {
                  displayName: name.trim() || space.primaryDomain,
                  slug: slug.trim(),
                });
              }}
            >
              Save identity
            </Button>
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup
        title="Storage quota"
        hint="Limits for this mail setup and the default given to new mail accounts."
        divided
      >
        <Card className="gap-4 px-4 py-4">
          <Field>
            <FieldLabel htmlFor="sp-quota">Total storage quota (GB)</FieldLabel>
            <Input
              id="sp-quota"
              inputMode="numeric"
              value={quotaGb}
              disabled={space.billingManaged}
              onChange={(e) => setQuotaGb(e.target.value)}
            />
            <FieldDescription>
              {space.billingManaged
                ? "Managed by your Haku Cloud billing plan. Upgrade your plan to raise this limit."
                : `Currently using ${space.usedGb.toFixed(1)} GB of ${space.quotaGb} GB.`}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="sp-default-mb">Default per mail account (MB)</FieldLabel>
            <Input
              id="sp-default-mb"
              inputMode="numeric"
              value={defaultMb}
              onChange={(e) => setDefaultMb(e.target.value)}
            />
            <FieldDescription>
              Applied to mail accounts that do not have a custom storage quota.
            </FieldDescription>
          </Field>
          <div className="flex justify-end">
            <Button
              variant="outline"
              onClick={() => {
                const parsedGb = Number.parseFloat(quotaGb);
                const parsedMb = Number.parseInt(defaultMb, 10);
                if (!space.billingManaged && (!Number.isFinite(parsedGb) || parsedGb < 1)) {
                  toast.error("Enter a total storage quota of at least 1 GB.");
                  return;
                }
                if (!Number.isFinite(parsedMb) || parsedMb < 64) {
                  toast.error("Default mail account quota must be at least 64 MB.");
                  return;
                }
                ctx.updateSpaceSettings(space.id, {
                  quotaGb: space.billingManaged ? space.quotaGb : parsedGb,
                  defaultAccountQuotaMb: parsedMb,
                });
              }}
            >
              Save quotas
            </Button>
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup
        title="Domains"
        hint={`Domains that share storage, limits and mail accounts with ${space.primaryDomain}.`}
        divided
      >
        <Card className="gap-0 py-0">
          {space.domains.map((dom) => (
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
                    onClick={() => ctx.makePrimaryDomain(space.id, dom.name)}
                  >
                    Make primary
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => ctx.goDomainDetail(space.id, dom.name)}
                >
                  Records
                </Button>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/20 px-4 py-3">
            <Text variant="caption">
              Add another domain to share mailboxes and storage with {space.primaryDomain}.
            </Text>
            <Button
              variant="outline"
              size="sm"
              onClick={() => ctx.openAddDomain({ kind: "add-to-space", spaceId: space.id })}
            >
              <Glyph name="plus" data-icon="inline-start" />
              Add domain here
            </Button>
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup
        title="Self-service"
        hint="What people can do on their own mail account page (/mail-account)."
        divided
      >
        <Card className="gap-0 py-0">
          <div className="flex items-center justify-between gap-6 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />} size="sm" tone="foreground">
                Allow mail accounts to delete themselves
              </Text>
              <Text variant="caption">
                Off by default so an organization can retain a mailbox after a person leaves.
              </Text>
            </div>
            <Switch
              aria-label="Allow mail accounts to delete themselves"
              checked={space.allowSelfDelete}
              onCheckedChange={(checked) =>
                ctx.updateSpaceSettings(space.id, { allowSelfDelete: checked })
              }
            />
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup title="Danger zone" hint="Permanent and cannot be undone." divided>
        <Card className="gap-0 border-destructive/50 py-0">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />}>Delete {space.primaryDomain}</Text>
              <Text variant="caption">
                Deletes all {space.domains.length}{" "}
                {space.domains.length === 1 ? "domain" : "domains"}, {space.accounts.length} mail{" "}
                {space.accounts.length === 1 ? "account" : "accounts"} and every stored message.
              </Text>
            </div>
            <Button variant="destructive" onClick={() => ctx.openDeleteSpace(space.id)}>
              Delete {space.primaryDomain}
            </Button>
          </div>
        </Card>
      </SettingsGroup>
    </div>
  );
}

/** Dispatches the active screen into any variant's content container. */
function ActiveScreenContent({ ctx }: { ctx: ConsoleCtx }) {
  if (ctx.screen === "org-overview" || !ctx.space) {
    return <OrgOverviewScreen ctx={ctx} />;
  }
  if (ctx.screen === "accounts") {
    return <MailAccountsScreen ctx={ctx} space={ctx.space} />;
  }
  if (ctx.screen === "account-detail" && ctx.selectedAccount) {
    return <MailAccountDetailScreen ctx={ctx} space={ctx.space} account={ctx.selectedAccount} />;
  }
  if (ctx.screen === "domains") {
    return <DomainsScreen ctx={ctx} space={ctx.space} />;
  }
  if (ctx.screen === "domain-detail" && ctx.selectedDomain) {
    return <DomainDetailScreen ctx={ctx} space={ctx.space} domain={ctx.selectedDomain} />;
  }
  if (ctx.screen === "settings") {
    return <SpaceSettingsScreen ctx={ctx} space={ctx.space} />;
  }
  return <MailAccountsScreen ctx={ctx} space={ctx.space} />;
}

/** Shared contextual breadcrumbs shown inside the content area. */
function ContentBreadcrumbs({ ctx }: { ctx: ConsoleCtx }) {
  const items: { label: string; go?: (() => void) | undefined }[] = [];

  if (!ctx.isSingleSpace) {
    items.push({
      label: ctx.org.name,
      go: ctx.screen === "org-overview" ? undefined : ctx.goOrgOverview,
    });
  }

  if (ctx.screen !== "org-overview" && ctx.space) {
    const sp = ctx.space;
    items.push({
      label: sp.primaryDomain,
      go: ctx.screen === "accounts" ? undefined : () => ctx.goSpaceSection(sp.id, "accounts"),
    });
    if (ctx.screen === "accounts") {
      items.push({ label: "Mail accounts" });
    } else if (ctx.screen === "account-detail" && ctx.selectedAccount) {
      items.push({
        label: "Mail accounts",
        go: () => ctx.goSpaceSection(sp.id, "accounts"),
      });
      items.push({ label: ctx.selectedAccount.address });
    } else if (ctx.screen === "domains") {
      items.push({ label: "Domains" });
    } else if (ctx.screen === "domain-detail" && ctx.selectedDomain) {
      items.push({
        label: "Domains",
        go: () => ctx.goSpaceSection(sp.id, "domains"),
      });
      items.push({ label: ctx.selectedDomain.name });
    } else if (ctx.screen === "settings") {
      items.push({ label: "Settings" });
    }
  }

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

// ---------------------------------------------------------------------------
// Variant A: Collapsible sidebar (User's idea)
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

function VariantACollapsibleSidebar({ ctx }: { ctx: ConsoleCtx }) {
  const [openMap, setOpenMap] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(ctx.org.spaces.map((s) => [s.id, s.id === ctx.space?.id])),
  );

  // Ensure active space expands automatically when navigated to
  useEffect(() => {
    if (ctx.space) {
      setOpenMap((prev) => ({ ...prev, [ctx.space!.id]: true }));
    }
  }, [ctx.space?.id]);

  return (
    <Text render={<SidebarProvider className="min-h-screen" />} size="sm">
      <Sidebar>
        <SidebarHeader className="gap-3 p-4">
          <div className="flex items-center gap-2 px-1">
            <Logo className="size-4" />
            <Text variant="heading" level={2} size="xs">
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
              Jump to…
              <KbdGroup className="ml-auto">
                <Kbd>⌘</Kbd>
                <Kbd>K</Kbd>
              </KbdGroup>
            </Text>

            {ctx.isSingleSpace && ctx.space ? (
              /* Graceful 1-domain degradation: zero tree hierarchy */
              <SidebarMenu className="mt-2">
                <SidebarMenuItem>
                  <SidebarActionClose
                    active={ctx.screen === "accounts" || ctx.screen === "account-detail"}
                    onSelect={() => ctx.goSpaceSection(ctx.space!.id, "accounts")}
                  >
                    <Glyph name="mail" />
                    <Text render={<span />}>Mail accounts</Text>
                  </SidebarActionClose>
                  <SidebarMenuBadge>{ctx.space.accounts.length}</SidebarMenuBadge>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarActionClose
                    active={ctx.screen === "domains" || ctx.screen === "domain-detail"}
                    onSelect={() => ctx.goSpaceSection(ctx.space!.id, "domains")}
                  >
                    <Glyph name="globe" />
                    <Text render={<span />}>Domains</Text>
                  </SidebarActionClose>
                  <SidebarMenuBadge>{ctx.space.domains.length}</SidebarMenuBadge>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarActionClose
                    active={ctx.screen === "settings"}
                    onSelect={() => ctx.goSpaceSection(ctx.space!.id, "settings")}
                  >
                    <Glyph name="settings" />
                    <Text render={<span />}>Settings</Text>
                  </SidebarActionClose>
                </SidebarMenuItem>
              </SidebarMenu>
            ) : (
              /* Multi-domain collapsible tree: each Primary Domain expands its own children */
              <>
                <SidebarMenu className="mt-1">
                  <SidebarMenuItem>
                    <SidebarActionClose
                      active={ctx.screen === "org-overview"}
                      onSelect={ctx.goOrgOverview}
                    >
                      <Glyph name="grid" />
                      <Text render={<span />}>Overview</Text>
                    </SidebarActionClose>
                    <SidebarMenuBadge>{ctx.org.spaces.length}</SidebarMenuBadge>
                  </SidebarMenuItem>
                </SidebarMenu>

                <SidebarGroup className="px-0 pt-3">
                  <SidebarGroupLabel>Mail domains</SidebarGroupLabel>
                  <SidebarGroupAction
                    title="Add a domain"
                    aria-label="Add a domain"
                    onClick={() => ctx.openAddDomain({ kind: "new-space" })}
                  >
                    <Glyph name="plus" />
                  </SidebarGroupAction>
                  <SidebarMenu className="gap-1">
                    {ctx.org.spaces.map((sp) => {
                      const st = spaceStatus(sp);
                      const isOpen = openMap[sp.id] ?? false;
                      const isCurrentSpace =
                        ctx.screen !== "org-overview" && ctx.space?.id === sp.id;
                      const extra = sp.domains.length - 1;
                      return (
                        <Collapsible
                          key={sp.id}
                          open={isOpen}
                          onOpenChange={(next) =>
                            setOpenMap((prev) => ({ ...prev, [sp.id]: next }))
                          }
                        >
                          <SidebarMenuItem>
                            <CollapsibleTrigger className="flex h-8 w-full items-center gap-2 px-2 py-1 hover:bg-sidebar-accent">
                              <StatusGlyph state={st.state} />
                              <Text
                                render={<span className="truncate" />}
                                size="xs"
                                tone={isCurrentSpace ? "foreground" : "muted"}
                              >
                                {sp.primaryDomain}
                              </Text>
                              {extra > 0 && (
                                <Text
                                  variant="caption"
                                  render={<span className="ml-auto shrink-0" />}
                                >
                                  +{extra}
                                </Text>
                              )}
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                              <SidebarMenuSub>
                                <SidebarMenuSubItem>
                                  <SidebarMenuSubButton
                                    render={<button type="button" className="w-full" />}
                                    isActive={
                                      isCurrentSpace &&
                                      (ctx.screen === "accounts" ||
                                        ctx.screen === "account-detail")
                                    }
                                    onClick={() => ctx.goSpaceSection(sp.id, "accounts")}
                                  >
                                    <Glyph name="mail" />
                                    <span className="flex-1 text-left">Mail accounts</span>
                                    <Text variant="caption" numeric>
                                      {sp.accounts.length}
                                    </Text>
                                  </SidebarMenuSubButton>
                                </SidebarMenuSubItem>
                                <SidebarMenuSubItem>
                                  <SidebarMenuSubButton
                                    render={<button type="button" className="w-full" />}
                                    isActive={
                                      isCurrentSpace &&
                                      (ctx.screen === "domains" || ctx.screen === "domain-detail")
                                    }
                                    onClick={() => ctx.goSpaceSection(sp.id, "domains")}
                                  >
                                    <Glyph name="globe" />
                                    <span className="flex-1 text-left">Domains</span>
                                    <Text variant="caption" numeric>
                                      {sp.domains.length}
                                    </Text>
                                  </SidebarMenuSubButton>
                                </SidebarMenuSubItem>
                                <SidebarMenuSubItem>
                                  <SidebarMenuSubButton
                                    render={<button type="button" className="w-full" />}
                                    isActive={isCurrentSpace && ctx.screen === "settings"}
                                    onClick={() => ctx.goSpaceSection(sp.id, "settings")}
                                  >
                                    <Glyph name="settings" />
                                    <span className="flex-1 text-left">Settings</span>
                                  </SidebarMenuSubButton>
                                </SidebarMenuSubItem>
                              </SidebarMenuSub>
                            </CollapsibleContent>
                          </SidebarMenuItem>
                        </Collapsible>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroup>
              </>
            )}
          </SidebarGroup>

          {ctx.isSingleSpace && (
            <SidebarGroup className="mt-auto">
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start"
                onClick={() => ctx.openAddDomain({ kind: "new-space" })}
              >
                <Glyph name="plus" data-icon="inline-start" />
                Add a domain
              </Button>
            </SidebarGroup>
          )}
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
        <SlugAddressBar path={ctx.urlPath} />
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 pb-20 md:px-10 md:py-8">
          <ContentBreadcrumbs ctx={ctx} />
          <ActiveScreenContent ctx={ctx} />
        </div>
      </SidebarInset>
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Variant B: Scope picker + flat sidebar (Vercel / Linear-style)
// ---------------------------------------------------------------------------

function VariantBScopePicker({ ctx }: { ctx: ConsoleCtx }) {
  const activeSpace = ctx.space;
  const activeSt = activeSpace ? spaceStatus(activeSpace) : null;

  return (
    <Text render={<SidebarProvider className="min-h-screen" />} size="sm">
      <Sidebar>
        <SidebarHeader className="gap-3 p-4">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <Logo className="size-4" />
              <Text variant="heading" level={2} size="xs">
                HAKU.
              </Text>
            </div>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Search or jump"
              onClick={ctx.openCommandPalette}
            >
              <Glyph name="search" />
            </Button>
          </div>

          {/* 1. Organization picker */}
          <OrgSwitcher
            orgs={ctx.orgs}
            currentOrg={ctx.org}
            onSelectOrg={ctx.selectOrg}
            onCreateOrg={ctx.openCreateOrg}
          />

          {/* 2. Domain scope picker — disappears cleanly when organization has only 1 domain */}
          {!ctx.isSingleSpace && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<SidebarMenuButton variant="outline" className="h-10 px-3" />}
              >
                {ctx.screen === "org-overview" || !activeSpace ? (
                  <>
                    <Glyph name="grid" />
                    <Text render={<span className="flex-1 truncate" />} size="xs" tone="foreground">
                      All mail domains
                    </Text>
                  </>
                ) : (
                  <>
                    {activeSt && <StatusGlyph state={activeSt.state} />}
                    <Text render={<span className="flex-1 truncate" />} size="xs" tone="foreground">
                      {activeSpace.primaryDomain}
                    </Text>
                  </>
                )}
                <Text render={<span className="inline-flex" />} size="xs" tone="muted">
                  <Glyph name="chevrons-vertical" />
                </Text>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-60">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Scope</DropdownMenuLabel>
                  <DropdownMenuItem onClick={ctx.goOrgOverview}>
                    <Glyph name="grid" />
                    <span className="flex-1">All mail domains</span>
                    {ctx.screen === "org-overview" && <Glyph name="check" />}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Primary domains</DropdownMenuLabel>
                  {ctx.org.spaces.map((sp) => {
                    const st = spaceStatus(sp);
                    return (
                      <DropdownMenuItem
                        key={sp.id}
                        onClick={() => ctx.goSpaceSection(sp.id, "accounts")}
                      >
                        <StatusGlyph state={st.state} />
                        <span className="flex-1 truncate">{sp.primaryDomain}</span>
                        {sp.domains.length > 1 && (
                          <Text variant="caption">+{sp.domains.length - 1}</Text>
                        )}
                        {ctx.screen !== "org-overview" && ctx.space?.id === sp.id && (
                          <Glyph name="check" />
                        )}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => ctx.openAddDomain({ kind: "new-space" })}>
                  <Glyph name="plus" />
                  <span>Add a domain</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </SidebarHeader>

        <SidebarContent className="px-2">
          <SidebarGroup>
            {ctx.screen === "org-overview" && !ctx.isSingleSpace ? (
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarActionClose active onSelect={ctx.goOrgOverview}>
                    <Glyph name="grid" />
                    <Text render={<span />}>Overview</Text>
                  </SidebarActionClose>
                  <SidebarMenuBadge>{ctx.org.spaces.length}</SidebarMenuBadge>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarActionClose
                    active={false}
                    onSelect={() => ctx.openAddDomain({ kind: "new-space" })}
                  >
                    <Glyph name="plus" />
                    <Text render={<span />}>Add a domain</Text>
                  </SidebarActionClose>
                </SidebarMenuItem>
              </SidebarMenu>
            ) : (
              activeSpace && (
                <>
                  <SidebarGroupLabel>
                    {ctx.isSingleSpace ? activeSpace.primaryDomain : "Workspace"}
                  </SidebarGroupLabel>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarActionClose
                        active={ctx.screen === "accounts" || ctx.screen === "account-detail"}
                        onSelect={() => ctx.goSpaceSection(activeSpace.id, "accounts")}
                      >
                        <Glyph name="mail" />
                        <Text render={<span />}>Mail accounts</Text>
                      </SidebarActionClose>
                      <SidebarMenuBadge>{activeSpace.accounts.length}</SidebarMenuBadge>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarActionClose
                        active={ctx.screen === "domains" || ctx.screen === "domain-detail"}
                        onSelect={() => ctx.goSpaceSection(activeSpace.id, "domains")}
                      >
                        <Glyph name="globe" />
                        <Text render={<span />}>Domains</Text>
                      </SidebarActionClose>
                      <SidebarMenuBadge>{activeSpace.domains.length}</SidebarMenuBadge>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarActionClose
                        active={ctx.screen === "settings"}
                        onSelect={() => ctx.goSpaceSection(activeSpace.id, "settings")}
                      >
                        <Glyph name="settings" />
                        <Text render={<span />}>Settings</Text>
                      </SidebarActionClose>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </>
              )
            )}
          </SidebarGroup>

          {ctx.isSingleSpace && (
            <SidebarGroup className="mt-auto">
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-start"
                onClick={() => ctx.openAddDomain({ kind: "new-space" })}
              >
                <Glyph name="plus" data-icon="inline-start" />
                Add a domain
              </Button>
            </SidebarGroup>
          )}
        </SidebarContent>

        <SidebarFooter className="p-4">
          {activeSpace && ctx.screen !== "org-overview" && (
            <div className="mb-2 flex flex-col gap-1.5 border border-sidebar-border bg-background/50 p-3">
              <div className="flex items-center justify-between">
                <Text variant="caption">Storage</Text>
                <Text variant="caption" numeric>
                  {activeSpace.usedGb.toFixed(1)} / {activeSpace.quotaGb} GB
                </Text>
              </div>
              <ProgressBar
                label="Storage usage"
                hideLabel
                value={activeSpace.usedGb}
                max={activeSpace.quotaGb}
                color="var(--foreground)"
              />
            </div>
          )}
          <div className="flex items-center gap-2 px-1">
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
        <SlugAddressBar path={ctx.urlPath} />
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 pb-20 md:px-10 md:py-8">
          <ContentBreadcrumbs ctx={ctx} />
          <ActiveScreenContent ctx={ctx} />
        </div>
      </SidebarInset>
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Variant C: Overview-first drill-in + breadcrumbs (no sidebar)
// ---------------------------------------------------------------------------

function VariantCOverviewDrillIn({ ctx }: { ctx: ConsoleCtx }) {
  const activeSpace = ctx.space;
  const activeTab =
    ctx.screen === "domains" || ctx.screen === "domain-detail"
      ? "domains"
      : ctx.screen === "settings"
        ? "settings"
        : "accounts";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Top navigation bar — zero sidebar */}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4 md:px-8">
          <button
            type="button"
            onClick={
              ctx.isSingleSpace && activeSpace
                ? () => ctx.goSpaceSection(activeSpace.id, "accounts")
                : ctx.goOrgOverview
            }
            className="flex items-center gap-2"
          >
            <Logo className="size-4" />
            <Text variant="heading" level={2} size="xs">
              HAKU.
            </Text>
          </button>

          <Text variant="caption">/</Text>

          <OrgSwitcher
            orgs={ctx.orgs}
            currentOrg={ctx.org}
            onSelectOrg={ctx.selectOrg}
            onCreateOrg={ctx.openCreateOrg}
            compact
          />

          {/* Inline breadcrumb domain hopper when drilled in */}
          {ctx.screen !== "org-overview" && activeSpace && (
            <>
              <Text variant="caption">/</Text>
              {ctx.isSingleSpace ? (
                <Text size="xs" tone="foreground">
                  {activeSpace.primaryDomain}
                </Text>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={<Button variant="outline" size="sm" className="gap-2" />}
                  >
                    <StatusGlyph state={spaceStatus(activeSpace).state} />
                    <span>{activeSpace.primaryDomain}</span>
                    <Glyph name="chevrons-vertical" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="w-56">
                    <DropdownMenuItem onClick={ctx.goOrgOverview}>
                      <Glyph name="caret-left" />
                      <span>All mail domains</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {ctx.org.spaces.map((sp) => (
                      <DropdownMenuItem
                        key={sp.id}
                        onClick={() => ctx.goSpaceSection(sp.id, activeTab)}
                      >
                        <StatusGlyph state={spaceStatus(sp).state} />
                        <span className="flex-1 truncate">{sp.primaryDomain}</span>
                        {sp.id === activeSpace.id && <Glyph name="check" />}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => ctx.openAddDomain({ kind: "new-space" })}>
                      <Glyph name="plus" />
                      <span>Add a domain</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          )}

          <div className="ml-auto flex items-center gap-2">
            {ctx.isSingleSpace && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => ctx.openAddDomain({ kind: "new-space" })}
              >
                <Glyph name="plus" data-icon="inline-start" />
                Add domain
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={ctx.openCommandPalette}>
              <Glyph name="search" data-icon="inline-start" />
              <Kbd>⌘K</Kbd>
            </Button>
          </div>
        </div>

        {/* Horizontal section tabs appear only once drilled into a domain (or always for 1-domain org) */}
        {ctx.screen !== "org-overview" && activeSpace && (
          <div className="border-t border-border bg-background">
            <div className="mx-auto flex max-w-5xl items-center justify-between px-4 md:px-8">
              <Tabs
                value={activeTab}
                onValueChange={(val) => {
                  if (val === "accounts" || val === "domains" || val === "settings") {
                    ctx.goSpaceSection(activeSpace.id, val);
                  }
                }}
              >
                <TabsList variant="line" className="border-b-0">
                  <TabsTrigger value="accounts">
                    <Glyph name="mail" />
                    Mail accounts ({activeSpace.accounts.length})
                  </TabsTrigger>
                  <TabsTrigger value="domains">
                    <Glyph name="globe" />
                    Domains ({activeSpace.domains.length})
                  </TabsTrigger>
                  <TabsTrigger value="settings">
                    <Glyph name="settings" />
                    Settings
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              {!ctx.isSingleSpace && (
                <Button variant="outline" size="sm" onClick={ctx.goOrgOverview}>
                  <Glyph name="caret-left" data-icon="inline-start" />
                  All domains
                </Button>
              )}
            </div>
          </div>
        )}
      </header>

      <SlugAddressBar path={ctx.urlPath} />

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8 pb-24 md:px-8">
        {(ctx.screen === "domain-detail" || ctx.screen === "account-detail") && (
          <ContentBreadcrumbs ctx={ctx} />
        )}
        <ActiveScreenContent ctx={ctx} />
      </main>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Variant D: Top domain tabs + slim section rail
// ---------------------------------------------------------------------------

function VariantDTopTabs({ ctx }: { ctx: ConsoleCtx }) {
  const activeSpace = ctx.space;
  const inOverview = !ctx.isSingleSpace && ctx.screen === "org-overview";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Top workspace tab strip */}
      <header className="border-b border-border bg-card">
        <div className="flex flex-wrap items-stretch border-b border-border px-4">
          <div className="flex items-center gap-3 border-r border-border py-2 pr-4">
            <Logo className="size-4" />
            <OrgSwitcher
              orgs={ctx.orgs}
              currentOrg={ctx.org}
              onSelectOrg={ctx.selectOrg}
              onCreateOrg={ctx.openCreateOrg}
              compact
            />
          </div>

          {ctx.isSingleSpace && activeSpace ? (
            /* Single-domain org: collapse tab strip into one clean domain label */
            <div className="flex flex-1 items-center justify-between gap-3 px-4 py-2">
              <div className="flex items-center gap-2">
                <StatusGlyph state={spaceStatus(activeSpace).state} />
                <Text size="sm" tone="foreground">
                  {activeSpace.primaryDomain}
                </Text>
                <Badge variant="outline">{spaceStatus(activeSpace).label}</Badge>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => ctx.openAddDomain({ kind: "new-space" })}
                >
                  <Glyph name="plus" data-icon="inline-start" />
                  Add domain
                </Button>
                <Button variant="outline" size="sm" onClick={ctx.openCommandPalette}>
                  <Glyph name="search" data-icon="inline-start" />
                  <Kbd>⌘K</Kbd>
                </Button>
              </div>
            </div>
          ) : (
            /* Multi-domain org: horizontal browser-style tabs across the top */
            <div className="flex flex-1 items-stretch overflow-x-auto">
              <button
                type="button"
                onClick={ctx.goOrgOverview}
                className={cn(
                  "flex items-center gap-2 border-r border-border px-4 py-2.5 transition-colors",
                  inOverview
                    ? "bg-background text-foreground"
                    : "bg-card text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                )}
              >
                <Glyph name="grid" />
                <Text render={<span />} size="xs" tone={inOverview ? "foreground" : "muted"}>
                  All ({ctx.org.spaces.length})
                </Text>
              </button>

              {ctx.org.spaces.map((sp) => {
                const isActive = !inOverview && activeSpace?.id === sp.id;
                const st = spaceStatus(sp);
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => ctx.goSpaceSection(sp.id, "accounts")}
                    className={cn(
                      "relative flex items-center gap-2 border-r border-border px-4 py-2.5 transition-colors",
                      isActive
                        ? "bg-background text-foreground"
                        : "bg-card text-muted-foreground hover:bg-muted/40 hover:text-foreground",
                    )}
                  >
                    <StatusGlyph state={st.state} />
                    <Text render={<span />} size="xs" tone={isActive ? "foreground" : "muted"}>
                      {sp.primaryDomain}
                    </Text>
                    {sp.domains.length > 1 && (
                      <Text variant="caption">+{sp.domains.length - 1}</Text>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                aria-label="Add a domain"
                onClick={() => ctx.openAddDomain({ kind: "new-space" })}
                className="flex items-center gap-1.5 border-r border-border px-3 py-2.5 text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
              >
                <Glyph name="plus" />
                <Text variant="caption">Add domain</Text>
              </button>

              <div className="ml-auto flex items-center px-3">
                <Button variant="outline" size="sm" onClick={ctx.openCommandPalette}>
                  <Glyph name="search" data-icon="inline-start" />
                  <Kbd>⌘K</Kbd>
                </Button>
              </div>
            </div>
          )}
        </div>
        <SlugAddressBar path={ctx.urlPath} />
      </header>

      <div className="flex flex-1">
        {/* Slim left rail — strictly 3 items for the open domain tab */}
        {!inOverview && activeSpace && (
          <aside className="hidden w-52 shrink-0 flex-col justify-between border-r border-border bg-sidebar p-4 md:flex">
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1 border-b border-sidebar-border pb-3">
                <Text variant="caption">Active mail setup</Text>
                <Text size="sm" tone="foreground" render={<span className="truncate" />}>
                  {activeSpace.primaryDomain}
                </Text>
              </div>
              <nav aria-label="Domain sections" className="flex flex-col gap-1">
                {(
                  [
                    {
                      key: "accounts",
                      label: "Mail accounts",
                      icon: "mail",
                      count: activeSpace.accounts.length,
                      active: ctx.screen === "accounts" || ctx.screen === "account-detail",
                    },
                    {
                      key: "domains",
                      label: "Domains",
                      icon: "globe",
                      count: activeSpace.domains.length,
                      active: ctx.screen === "domains" || ctx.screen === "domain-detail",
                    },
                    {
                      key: "settings",
                      label: "Settings",
                      icon: "settings",
                      count: null,
                      active: ctx.screen === "settings",
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => ctx.goSpaceSection(activeSpace.id, item.key)}
                    className={cn(
                      "flex h-8 items-center gap-2 px-2 text-left transition-colors",
                      item.active
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Glyph name={item.icon} />
                    <Text
                      render={<span className="flex-1" />}
                      size="xs"
                      tone={item.active ? "foreground" : "muted"}
                    >
                      {item.label}
                    </Text>
                    {item.count !== null && (
                      <Text variant="caption" numeric>
                        {item.count}
                      </Text>
                    )}
                  </button>
                ))}
              </nav>
            </div>

            <div className="flex flex-col gap-2 border-t border-sidebar-border pt-3">
              <div className="flex items-center justify-between">
                <Text variant="caption">Storage</Text>
                <Text variant="caption" numeric>
                  {activeSpace.usedGb.toFixed(1)}/{activeSpace.quotaGb} GB
                </Text>
              </div>
              <ProgressBar
                label="Storage"
                hideLabel
                value={activeSpace.usedGb}
                max={activeSpace.quotaGb}
                color="var(--foreground)"
              />
            </div>
          </aside>
        )}

        <main className="min-w-0 flex-1">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 pb-24 md:px-10 md:py-8">
            <ContentBreadcrumbs ctx={ctx} />
            <ActiveScreenContent ctx={ctx} />
          </div>
        </main>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Variant E: Command-palette-first + quiet canvas
// ---------------------------------------------------------------------------

function VariantECommandFirst({ ctx }: { ctx: ConsoleCtx }) {
  const activeSpace = ctx.space;

  // Variant E adds 1-4 section keys and [ / ] domain cycling
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "1" && !ctx.isSingleSpace) {
        ctx.goOrgOverview();
      } else if (e.key === "2" && activeSpace) {
        ctx.goSpaceSection(activeSpace.id, "accounts");
      } else if (e.key === "3" && activeSpace) {
        ctx.goSpaceSection(activeSpace.id, "domains");
      } else if (e.key === "4" && activeSpace) {
        ctx.goSpaceSection(activeSpace.id, "settings");
      } else if ((e.key === "[" || e.key === "]") && !ctx.isSingleSpace && ctx.org.spaces.length > 1) {
        const idx = ctx.org.spaces.findIndex((s) => s.id === activeSpace?.id);
        const step = e.key === "]" ? 1 : -1;
        const next = ctx.org.spaces[(idx + step + ctx.org.spaces.length) % ctx.org.spaces.length];
        if (next) {
          const section =
            ctx.screen === "domains" || ctx.screen === "domain-detail"
              ? "domains"
              : ctx.screen === "settings"
                ? "settings"
                : "accounts";
          ctx.goSpaceSection(next.id, section);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctx, activeSpace]);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Ultra-minimal top command bar */}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-3 px-4 md:px-8">
          <Logo className="size-4" />
          <OrgSwitcher
            orgs={ctx.orgs}
            currentOrg={ctx.org}
            onSelectOrg={ctx.selectOrg}
            onCreateOrg={ctx.openCreateOrg}
            compact
          />

          {/* Central command bar trigger */}
          <button
            type="button"
            onClick={ctx.openCommandPalette}
            className="flex h-8 min-w-0 flex-1 items-center gap-2 border border-input bg-background px-3 text-left transition-colors hover:border-foreground/50"
          >
            <Text render={<span className="inline-flex" />} size="xs" tone="muted">
              <Glyph name="search" />
            </Text>
            <Text render={<span className="flex-1 truncate" />} size="xs" tone="muted">
              {ctx.screen === "org-overview"
                ? `Jump to any domain, mail account or setting in ${ctx.org.name}…`
                : `${activeSpace?.primaryDomain ?? ctx.org.name} — jump anywhere or run a command…`}
            </Text>
            <KbdGroup>
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </KbdGroup>
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
              <Glyph name="plus" data-icon="inline-start" />
              New
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {activeSpace && (
                <DropdownMenuItem onClick={() => ctx.openCreateAccount(activeSpace.id)}>
                  <Glyph name="mail" />
                  <span>Create mail account on {activeSpace.primaryDomain}</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => ctx.openAddDomain({ kind: "new-space" })}>
                <Glyph name="globe" />
                <span>Add a new domain</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Quiet inline context & section strip */}
        <div className="border-t border-border bg-background/60">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-2 md:px-8">
            <div className="flex flex-wrap items-center gap-2">
              {!ctx.isSingleSpace && (
                <Button
                  variant={ctx.screen === "org-overview" ? "default" : "outline"}
                  size="sm"
                  onClick={ctx.goOrgOverview}
                >
                  Overview ({ctx.org.spaces.length})
                </Button>
              )}
              {activeSpace && (
                <>
                  {!ctx.isSingleSpace && (
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
                        <StatusGlyph state={spaceStatus(activeSpace).state} />
                        <span>{activeSpace.primaryDomain}</span>
                        <Glyph name="chevrons-vertical" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuLabel>Switch mail domain</DropdownMenuLabel>
                        {ctx.org.spaces.map((sp) => (
                          <DropdownMenuItem
                            key={sp.id}
                            onClick={() => ctx.goSpaceSection(sp.id, "accounts")}
                          >
                            <StatusGlyph state={spaceStatus(sp).state} />
                            <span className="flex-1">{sp.primaryDomain}</span>
                            {sp.id === activeSpace.id && <Glyph name="check" />}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                  <Button
                    variant={
                      ctx.screen === "accounts" || ctx.screen === "account-detail"
                        ? "default"
                        : "outline"
                    }
                    size="sm"
                    onClick={() => ctx.goSpaceSection(activeSpace.id, "accounts")}
                  >
                    Mail accounts
                  </Button>
                  <Button
                    variant={
                      ctx.screen === "domains" || ctx.screen === "domain-detail"
                        ? "default"
                        : "outline"
                    }
                    size="sm"
                    onClick={() => ctx.goSpaceSection(activeSpace.id, "domains")}
                  >
                    Domains
                  </Button>
                  <Button
                    variant={ctx.screen === "settings" ? "default" : "outline"}
                    size="sm"
                    onClick={() => ctx.goSpaceSection(activeSpace.id, "settings")}
                  >
                    Settings
                  </Button>
                </>
              )}
            </div>

            <div className="hidden items-center gap-3 sm:flex">
              {!ctx.isSingleSpace && (
                <Text variant="caption">
                  <Kbd>[</Kbd> <Kbd>]</Kbd> switch domain
                </Text>
              )}
              <Text variant="caption">
                <Kbd>{ctx.isSingleSpace ? "2–4" : "1–4"}</Kbd> sections
              </Text>
            </div>
          </div>
        </div>
      </header>

      <SlugAddressBar path={ctx.urlPath} />

      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-8 pb-24 md:px-8">
        <ContentBreadcrumbs ctx={ctx} />
        <ActiveScreenContent ctx={ctx} />
      </main>
    </div>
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
    return "This password appears on the list of common or breached passwords. Choose another.";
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
  const [mode, setMode] = useState<"setup-confirm" | "setup-password" | "sign-in" | "home">(
    "setup-confirm",
  );
  const [allowSelfDelete, setAllowSelfDelete] = useState(true);
  const [deleted, setDeleted] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  // Setup link password state
  const [setupPw, setSetupPw] = useState("");
  const [setupPwConfirm, setSetupPwConfirm] = useState("");

  // Sign-in state
  const [signInAddress, setSignInAddress] = useState("ada@northwind.io");
  const [signInPw, setSignInPw] = useState("");

  // Home state
  const [statRange, setStatRange] = useState<"7d" | "30d">("7d");
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmNewPw, setConfirmNewPw] = useState("");

  const setupErr = validateMailPassword(setupPw);
  const setupMismatch = setupPwConfirm.length > 0 && setupPw !== setupPwConfirm;
  const changeErr = validateMailPassword(newPw);

  const address = "ada@northwind.io";
  const orgName = "Northwind Labs";

  const path =
    mode === "setup-confirm" || mode === "setup-password"
      ? "/mail-account/setup/tkn_7f3a9c21"
      : mode === "sign-in"
        ? "/mail-account/sign-in"
        : "/mail-account";

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Prototype state switcher bar for reviewing all ADR 0021 states */}
      <SlugAddressBar
        path={path}
        extra={
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              aria-label="Mail account page flow"
              value={mode === "setup-password" ? "setup-confirm" : mode}
              onValueChange={(v) => {
                setDeleted(false);
                setMode(v as "setup-confirm" | "sign-in" | "home");
              }}
              options={[
                { value: "setup-confirm", label: "Setup link" },
                { value: "sign-in", label: "Sign in" },
                { value: "home", label: "Account page" },
              ]}
            />
            <div className="flex items-center gap-2 border-l border-border pl-3">
              <Text variant="caption">Self-delete policy:</Text>
              <Switch
                aria-label="Toggle self-delete policy"
                checked={allowSelfDelete}
                onCheckedChange={setAllowSelfDelete}
              />
              <Text variant="caption" tone={allowSelfDelete ? "foreground" : "muted"}>
                {allowSelfDelete ? "On" : "Off"}
              </Text>
            </div>
          </div>
        }
      />

      {/* End-user header (Haku mark + Organization name + Mail Account address) */}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-4 px-4 md:px-8">
          <div className="flex items-center gap-3">
            <Logo className="size-4" />
            <Text variant="heading" level={2} size="xs">
              HAKU.
            </Text>
            <Text variant="caption">·</Text>
            <Text size="xs" tone="foreground">
              {orgName}
            </Text>
          </div>
          {mode === "home" && !deleted && (
            <div className="flex items-center gap-3">
              <Text size="xs" tone="muted">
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
                {address} and all its stored messages have been permanently removed.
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
                Reset prototype view
              </Button>
            </EmptyContent>
          </Empty>
        ) : mode === "setup-confirm" ? (
          <div className="mx-auto flex w-full max-w-md flex-col gap-6 py-8">
            <Card className="gap-5 p-6">
              <div className="flex flex-col gap-2">
                <Status state="info">Single-use setup link</Status>
                <Text variant="heading" level={1} size="lg">
                  Set your mailbox password
                </Text>
                <Text variant="muted" size="xs">
                  You are setting the password for{" "}
                  <Text tone="foreground" render={<span />}>
                    {address}
                  </Text>{" "}
                  at {orgName}. Confirm below to spend this setup link and choose your password.
                </Text>
              </div>
              <div className="border border-border bg-muted/30 p-3">
                <Text variant="caption">
                  This confirmation step stops automated email scanners from using your link before
                  you open it. Link expires in 6 days.
                </Text>
              </div>
              <Button onClick={() => setMode("setup-password")}>Continue as {address}</Button>
            </Card>
          </div>
        ) : mode === "setup-password" ? (
          <div className="mx-auto flex w-full max-w-md flex-col gap-6 py-8">
            <Card className="gap-5 p-6">
              <div className="flex flex-col gap-1">
                <Text variant="heading" level={1} size="lg">
                  Choose a password
                </Text>
                <Text variant="muted" size="xs">
                  For {address}. Use this password to sign in to mail apps and this page.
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
                    placeholder="At least 12 characters"
                  />
                  <FieldDescription>
                    {setupErr ? (
                      <Text tone="destructive" size="xs" render={<span />}>
                        {setupErr}
                      </Text>
                    ) : (
                      "12 to 128 characters. Checked against common and breached passwords."
                    )}
                  </FieldDescription>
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
                disabled={
                  setupPw.length < 12 || Boolean(setupErr) || setupPw !== setupPwConfirm
                }
                onClick={() => {
                  setSetupPw("");
                  setSetupPwConfirm("");
                  setMode("home");
                  toast.success("Password set. Welcome to your mail account page.");
                }}
              >
                Set password and continue
              </Button>
            </Card>
          </div>
        ) : mode === "sign-in" ? (
          <div className="mx-auto flex w-full max-w-md flex-col gap-6 py-8">
            <Card className="gap-5 p-6">
              <div className="flex flex-col gap-1">
                <Text variant="heading" level={1} size="lg">
                  Mail account sign-in
                </Text>
                <Text variant="muted" size="xs">
                  Sign in with your email address and mailbox password to manage your password,
                  connect mail apps and check storage.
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
                    placeholder="Your mail account password"
                  />
                  <FieldDescription>
                    Separate from the admin console. Sign-in attempts are rate-limited.
                  </FieldDescription>
                </Field>
              </FieldGroup>
              <Button
                onClick={() => {
                  setMode("home");
                  toast.success(`Signed in as ${signInAddress}`);
                }}
              >
                Sign in
              </Button>
            </Card>
          </div>
        ) : (
          /* Home: end-user Mail Account page */
          <>
            <PageHeader>
              <PageHeaderRow>
                <div>
                  <PageHeaderTitle>{address}</PageHeaderTitle>
                  <PageHeaderDescription>
                    Manage your mailbox credentials, connect mail apps and inspect your usage.
                  </PageHeaderDescription>
                </div>
              </PageHeaderRow>
            </PageHeader>

            {/* Storage & quick stats */}
            <div className="grid gap-4 sm:grid-cols-3">
              <StatCard
                label="Storage used"
                value="1.42 GB"
                description="1.42 of 2.00 GB (71%)"
              >
                <ProgressBar
                  label="Mailbox storage"
                  hideLabel
                  value={1.42}
                  max={2.0}
                  color="var(--foreground)"
                />
              </StatCard>
              <StatCard
                label="Received (7d)"
                value="371"
                description="1,321 in the last 30 days"
              />
              <StatCard
                label="Sent (7d)"
                value="124"
                description="423 in the last 30 days"
              />
            </div>

            {/* Connect a mail app */}
            <Section
              title="Connect a mail app"
              hint="Use these settings in Apple Mail, Thunderbird, Fastmail-compatible JMAP clients or any IMAP/SMTP client."
            >
              <Card className="gap-4 p-4">
                <Tabs defaultValue="manual">
                  <TabsList>
                    <TabsTrigger value="manual">Manual settings</TabsTrigger>
                    <TabsTrigger value="apple">Apple Mail &amp; iOS</TabsTrigger>
                    <TabsTrigger value="thunderbird">Thunderbird</TabsTrigger>
                  </TabsList>

                  <TabsContent value="manual" className="pt-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <CopyField label="Email / Username" value={address} />
                      <CopyField label="Server hostname" value={EDGE_HOST} />
                      <CopyField label="IMAP (incoming)" value={`${EDGE_HOST} · port 993 (TLS)`} />
                      <CopyField
                        label="SMTP (outgoing)"
                        value={`${EDGE_HOST} · port 465 (TLS) or 587 (STARTTLS)`}
                      />
                    </div>
                    <div className="mt-4">
                      <CopyField label="JMAP session URL" value={`https://${EDGE_HOST}/jmap`} />
                    </div>
                  </TabsContent>

                  <TabsContent value="apple" className="pt-4">
                    <div className="flex flex-col gap-4">
                      <Text size="xs" tone="muted">
                        Download a signed configuration profile for macOS, iPhone or iPad. Opening
                        the profile configures IMAP and SMTP automatically; Apple Mail will prompt
                        you once for your password.
                      </Text>
                      <div>
                        <Button
                          variant="outline"
                          onClick={() => toast.success("Downloaded ada-northwind-io.mobileconfig")}
                        >
                          Download Apple profile (.mobileconfig)
                        </Button>
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="thunderbird" className="pt-4">
                    <div className="flex flex-col gap-2">
                      <Text size="xs" tone="foreground">
                        Automatic discovery via AutoConfig
                      </Text>
                      <Text size="xs" tone="muted">
                        Open Thunderbird, choose New Mail Account, and enter {address} with your
                        password. Thunderbird fetches IMAP (993 TLS) and SMTP (465 TLS) settings
                        automatically from {orgName}&rsquo;s AutoConfig record — no manual entry
                        needed.
                      </Text>
                    </div>
                  </TabsContent>
                </Tabs>
              </Card>
            </Section>

            {/* Mail statistics */}
            <Section
              title="Mail activity"
              hint="Messages received and sent by your mail account."
              action={
                <SegmentedControl
                  aria-label="Statistics range"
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
                  label={`Mail received and sent, last ${statRange}`}
                  series={MAIL_STAT_SERIES}
                  data={statRange === "7d" ? MAIL_ACCOUNT_STATS_7D : MAIL_ACCOUNT_STATS_30D}
                />
              </Card>
            </Section>

            {/* Storage breakdown */}
            <Section title="Storage breakdown" hint="Counted from raw RFC 822 message sizes across all mailboxes.">
              <Card className="p-4">
                <ProgressBar
                  label="Storage by mailbox"
                  max={2048}
                  unit=" MB"
                  parts={[
                    { label: "INBOX", value: 640, color: "var(--foreground)" },
                    { label: "Archive", value: 490, color: "var(--info)" },
                    { label: "Sent", value: 245, color: "var(--success)" },
                    { label: "Trash", value: 79, color: "var(--warning)" },
                  ]}
                />
              </Card>
            </Section>

            {/* Change password */}
            <Section
              title="Password"
              hint="Updates your password for IMAP, SMTP, JMAP and this page immediately."
            >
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
                        placeholder="12–128 characters"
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

            {/* Self-deletion (respects allowSelfDelete policy) */}
            {allowSelfDelete ? (
              <Section title="Delete mail account" hint="Permanent and cannot be undone.">
                <Card className="border-destructive/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <Text size="sm" tone="foreground">
                        Delete {address}
                      </Text>
                      <Text variant="caption">
                        Permanently removes your mailbox and every message inside it.
                      </Text>
                    </div>
                    <Button variant="destructive" onClick={() => setDeleteDialogOpen(true)}>
                      Delete my mail account
                    </Button>
                  </div>
                </Card>
              </Section>
            ) : (
              <Card className="p-4">
                <Text variant="caption">
                  Account deletion is turned off by {orgName}. Contact your organization
                  administrator if you need this mailbox removed.
                </Text>
              </Card>
            )}
          </>
        )}
      </main>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent confirmText={address}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {address}?</AlertDialogTitle>
            <AlertDialogDescription>
              Your mailbox, credentials and every stored message will be removed permanently.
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
// Root Prototype Component (state, modals, command palette & variant router)
// ---------------------------------------------------------------------------

function ResourcePagesPrototype() {
  const { variant, screen: searchScreen } = Route.useSearch();
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState<OrgData[]>(INITIAL_ORGS);
  const [orgId, setOrgId] = useState<string>(INITIAL_ORGS[0]!.id);
  const [spaceId, setSpaceId] = useState<string>(INITIAL_ORGS[0]!.spaces[0]!.id);
  const [screen, setScreen] = useState<ScreenKey>(searchScreen ?? "accounts");
  const [selectedDomainName, setSelectedDomainName] = useState<string | null>(null);
  const [selectedAccountAddress, setSelectedAccountAddress] = useState<string | null>(null);
  const [checkingDomain, setCheckingDomain] = useState<string | null>(null);

  // Sync `?screen=` search param if changed externally
  useEffect(() => {
    if (searchScreen) {
      setScreen(searchScreen);
    }
  }, [searchScreen]);

  // Modal state
  const [commandOpen, setCommandOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgDomain, setNewOrgDomain] = useState("");

  const [addDomainMode, setAddDomainMode] = useState<
    null | { kind: "new-space" } | { kind: "add-to-space"; spaceId: string }
  >(null);
  const [addDomainInput, setAddDomainInput] = useState("");

  const [createAcctSpaceId, setCreateAcctSpaceId] = useState<string | null>(null);
  const [newAcctLocal, setNewAcctLocal] = useState("");
  const [newAcctDomain, setNewAcctDomain] = useState<string>("");
  const [newAcctQuotaMb, setNewAcctQuotaMb] = useState("");
  const [newAcctWithLink, setNewAcctWithLink] = useState(true);
  const [newAcctEmail, setNewAcctEmail] = useState("");

  const [credentialsOnce, setCredentialsOnce] = useState<{
    address: string;
    password: string;
    setupLink: string | null;
    emailedTo: string | null;
    title: string;
  } | null>(null);

  const [resetPwTarget, setResetPwTarget] = useState<{
    spaceId: string;
    address: string;
  } | null>(null);
  const [resetWithLink, setResetWithLink] = useState(true);

  const [issueLinkTarget, setIssueLinkTarget] = useState<{
    spaceId: string;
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
    | { kind: "account"; spaceId: string; address: string }
    | { kind: "domain"; spaceId: string; domainName: string }
    | { kind: "space"; spaceId: string; primaryDomain: string }
  >(null);

  // Derived active org / space / domain / account
  const org = useMemo(() => orgs.find((o) => o.id === orgId) ?? orgs[0]!, [orgs, orgId]);
  const space = useMemo(
    () => org.spaces.find((s) => s.id === spaceId) ?? org.spaces[0] ?? null,
    [org, spaceId],
  );
  const isSingleSpace = org.spaces.length === 1;

  const selectedDomain = useMemo(() => {
    if (!space) return null;
    if (selectedDomainName) {
      return space.domains.find((d) => d.name === selectedDomainName) ?? space.domains[0] ?? null;
    }
    return space.domains[0] ?? null;
  }, [space, selectedDomainName]);

  const selectedAccount = useMemo(() => {
    if (!space) return null;
    if (selectedAccountAddress) {
      return (
        space.accounts.find((a) => a.address === selectedAccountAddress) ??
        space.accounts[0] ??
        null
      );
    }
    return space.accounts[0] ?? null;
  }, [space, selectedAccountAddress]);

  const setScreenAndSync = (next: ScreenKey) => {
    setScreen(next);
    void navigate({
      to: ".",
      search: (prev: object) => ({ ...prev, screen: next }),
      replace: true,
    });
  };

  // Global ⌘K shortcut (does not touch ArrowLeft/ArrowRight used by PrototypeSwitcher)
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

  const urlPath = useMemo(() => {
    if (screen === "org-overview" || !space) return `/${org.slug}`;
    if (screen === "accounts") return `/${org.slug}/${space.slug}/mail-accounts`;
    if (screen === "account-detail" && selectedAccount) {
      return `/${org.slug}/${space.slug}/mail-accounts/${selectedAccount.address}`;
    }
    if (screen === "domains") return `/${org.slug}/${space.slug}/domains`;
    if (screen === "domain-detail" && selectedDomain) {
      return `/${org.slug}/${space.slug}/domains/${selectedDomain.name}`;
    }
    if (screen === "settings") return `/${org.slug}/${space.slug}/settings`;
    return `/${org.slug}/${space.slug}`;
  }, [org.slug, space, screen, selectedAccount, selectedDomain]);

  // Actions
  const selectOrg = (nextOrgId: string) => {
    const target = orgs.find((o) => o.id === nextOrgId);
    if (!target) return;
    setOrgId(target.id);
    const firstSpace = target.spaces[0];
    if (firstSpace) {
      setSpaceId(firstSpace.id);
      setSelectedDomainName(firstSpace.domains[0]?.name ?? null);
      setSelectedAccountAddress(firstSpace.accounts[0]?.address ?? null);
    }
    // Single-domain org skips overview; multi-domain org opens overview in C/B or keeps current section
    if (target.spaces.length === 1) {
      setScreenAndSync("accounts");
    } else {
      setScreenAndSync("org-overview");
    }
  };

  const goOrgOverview = () => {
    if (isSingleSpace && space) {
      setScreenAndSync("accounts");
      return;
    }
    setScreenAndSync("org-overview");
  };

  const goSpaceSection = (targetSpaceId: string, section: "accounts" | "domains" | "settings") => {
    setSpaceId(targetSpaceId);
    setScreenAndSync(section);
  };

  const goDomainDetail = (targetSpaceId: string, domainName: string) => {
    setSpaceId(targetSpaceId);
    setSelectedDomainName(domainName);
    setScreenAndSync("domain-detail");
  };

  const goAccountDetail = (targetSpaceId: string, address: string) => {
    setSpaceId(targetSpaceId);
    setSelectedAccountAddress(address);
    setScreenAndSync("account-detail");
  };

  const handleCheckDomainRecords = (targetSpaceId: string, domainName: string) => {
    setCheckingDomain(domainName);
    setTimeout(() => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== org.id
            ? o
            : {
                ...o,
                spaces: o.spaces.map((sp) =>
                  sp.id !== targetSpaceId
                    ? sp
                    : {
                        ...sp,
                        domains: sp.domains.map((dom) => {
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
                          return {
                            ...dom,
                            pending: false,
                            records: nextRecords,
                          };
                        }),
                      },
                ),
              },
        ),
      );
      setCheckingDomain(null);
      toast.success(`Record check complete for ${domainName}`);
    }, 650);
  };

  const handleAddDomainSubmit = () => {
    const clean = addDomainInput.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!clean || !clean.includes(".")) {
      toast.error("Enter a valid domain name such as example.org.");
      return;
    }
    const alreadyExists = orgs.some((o) =>
      o.spaces.some((sp) => sp.domains.some((d) => d.name === clean)),
    );
    if (alreadyExists) {
      toast.error(`${clean} is already in use.`);
      return;
    }

    const token = generateToken();
    const newDomainObj: DomainData = {
      name: clean,
      isPrimary: addDomainMode?.kind === "new-space",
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
          note: `Publish this TXT record to verify ownership and admit ${clean}.`,
        },
        {
          id: `mx-${clean}`,
          kind: "mx",
          label: "Inbound MX",
          type: "MX",
          name: clean,
          expected: `10 ${EDGE_HOST}`,
          found: null,
          result: "missing",
          checkedAt: "just now",
          note: "Required for receiving inbound mail at Haku.",
        },
      ],
    };

    if (addDomainMode?.kind === "new-space") {
      const newSpId = `sp-${Date.now()}`;
      const newSpace: MailSpaceData = {
        id: newSpId,
        slug: slugifyDomain(clean),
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
        prev.map((o) => (o.id === org.id ? { ...o, spaces: [...o.spaces, newSpace] } : o)),
      );
      setAddDomainMode(null);
      setAddDomainInput("");
      setSpaceId(newSpId);
      setSelectedDomainName(clean);
      setScreenAndSync("domain-detail");
      toast.success(`Added ${clean}. Publish its required records to verify.`);
    } else if (addDomainMode?.kind === "add-to-space") {
      const targetSpId = addDomainMode.spaceId;
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== org.id
            ? o
            : {
                ...o,
                spaces: o.spaces.map((sp) =>
                  sp.id !== targetSpId ? sp : { ...sp, domains: [...sp.domains, newDomainObj] },
                ),
              },
        ),
      );
      setAddDomainMode(null);
      setAddDomainInput("");
      setSelectedDomainName(clean);
      setScreenAndSync("domain-detail");
      toast.success(`Added ${clean} as a pending domain.`);
    }
  };

  const handleCreateAccountSubmit = () => {
    if (!createAcctSpaceId) return;
    const sp = org.spaces.find((s) => s.id === createAcctSpaceId);
    if (!sp) return;
    const local = newAcctLocal.trim().toLowerCase();
    const dom = newAcctDomain || sp.domains.find((d) => !d.pending)?.name;
    if (!local || !dom) {
      toast.error("Enter a local part and pick an admitted domain.");
      return;
    }
    const address = `${local}@${dom}`;
    if (sp.accounts.some((a) => a.address === address)) {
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
        o.id !== org.id
          ? o
          : {
              ...o,
              spaces: o.spaces.map((item) =>
                item.id !== createAcctSpaceId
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
    setCreateAcctSpaceId(null);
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
          o.id !== org.id
            ? o
            : {
                ...o,
                spaces: o.spaces.map((sp) =>
                  sp.id !== deleteTarget.spaceId
                    ? sp
                    : {
                        ...sp,
                        accounts: sp.accounts.filter((a) => a.address !== deleteTarget.address),
                      },
                ),
              },
        ),
      );
      if (selectedAccountAddress === deleteTarget.address) {
        setSelectedAccountAddress(null);
        setScreenAndSync("accounts");
      }
      toast.success(`Deleted ${deleteTarget.address}`);
    } else if (deleteTarget.kind === "domain") {
      const targetSp = org.spaces.find((s) => s.id === deleteTarget.spaceId);
      const deletingLastDomain = targetSp && targetSp.domains.length <= 1;
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== org.id
            ? o
            : {
                ...o,
                spaces: deletingLastDomain
                  ? o.spaces.filter((sp) => sp.id !== deleteTarget.spaceId)
                  : o.spaces.map((sp) =>
                      sp.id !== deleteTarget.spaceId
                        ? sp
                        : {
                            ...sp,
                            domains: sp.domains.filter((d) => d.name !== deleteTarget.domainName),
                          },
                    ),
              },
        ),
      );
      setScreenAndSync(deletingLastDomain ? "org-overview" : "domains");
      toast.success(`Deleted ${deleteTarget.domainName}`);
    } else if (deleteTarget.kind === "space") {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== org.id
            ? o
            : { ...o, spaces: o.spaces.filter((sp) => sp.id !== deleteTarget.spaceId) },
        ),
      );
      setScreenAndSync("org-overview");
      toast.success(`Deleted ${deleteTarget.primaryDomain}`);
    }
    setDeleteTarget(null);
  };

  const ctx: ConsoleCtx = {
    orgs,
    org,
    space,
    screen,
    selectedDomain,
    selectedAccount,
    isSingleSpace,
    checkingDomain,
    urlPath,
    selectOrg,
    goOrgOverview,
    goSpaceSection,
    goDomainDetail,
    goAccountDetail,
    openAddDomain: (mode) => {
      setAddDomainInput("");
      setAddDomainMode(mode);
    },
    openCreateAccount: (spId) => {
      const sp = org.spaces.find((s) => s.id === spId);
      const firstAdmitted = sp?.domains.find((d) => !d.pending)?.name ?? "";
      setNewAcctDomain(firstAdmitted);
      setNewAcctLocal("");
      setNewAcctQuotaMb("");
      setNewAcctWithLink(true);
      setNewAcctEmail("");
      setCreateAcctSpaceId(spId);
    },
    openResetPassword: (spId, address) => {
      setResetWithLink(true);
      setResetPwTarget({ spaceId: spId, address });
    },
    openIssueSetupLink: (spId, address) => {
      setIssueLinkEmail("");
      setIssueLinkTarget({ spaceId: spId, address });
    },
    openDeleteAccount: (spId, address) => setDeleteTarget({ kind: "account", spaceId: spId, address }),
    openDeleteDomain: (spId, domainName) =>
      setDeleteTarget({ kind: "domain", spaceId: spId, domainName }),
    openDeleteSpace: (spId) => {
      const sp = org.spaces.find((s) => s.id === spId);
      if (sp) setDeleteTarget({ kind: "space", spaceId: spId, primaryDomain: sp.primaryDomain });
    },
    openCommandPalette: () => setCommandOpen(true),
    openCreateOrg: () => {
      setNewOrgName("");
      setNewOrgDomain("");
      setCreateOrgOpen(true);
    },
    checkDomainRecords: handleCheckDomainRecords,
    makePrimaryDomain: (spId, domainName) => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== org.id
            ? o
            : {
                ...o,
                spaces: o.spaces.map((sp) =>
                  sp.id !== spId
                    ? sp
                    : {
                        ...sp,
                        primaryDomain: domainName,
                        domains: sp.domains.map((d) => ({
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
    updateAccountQuota: (spId, address, quotaMb) => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== org.id
            ? o
            : {
                ...o,
                spaces: o.spaces.map((sp) =>
                  sp.id !== spId
                    ? sp
                    : {
                        ...sp,
                        accounts: sp.accounts.map((a) =>
                          a.address === address ? { ...a, quotaMb } : a,
                        ),
                      },
                ),
              },
        ),
      );
      toast.success(`Updated storage quota for ${address}`);
    },
    updateSpaceSettings: (spId, patch) => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== org.id
            ? o
            : {
                ...o,
                spaces: o.spaces.map((sp) => (sp.id === spId ? { ...sp, ...patch } : sp)),
              },
        ),
      );
      toast.success("Settings saved");
    },
  };

  const createAcctSpace = createAcctSpaceId
    ? org.spaces.find((s) => s.id === createAcctSpaceId) ?? null
    : null;
  const createAcctAdmitted = createAcctSpace?.domains.filter((d) => !d.pending) ?? [];

  return (
    <>
      <Toaster theme="dark" />

      {variant === "M" ? (
        <VariantMMailAccountPage />
      ) : variant === "A" ? (
        <VariantACollapsibleSidebar ctx={ctx} />
      ) : variant === "B" ? (
        <VariantBScopePicker ctx={ctx} />
      ) : variant === "C" ? (
        <VariantCOverviewDrillIn ctx={ctx} />
      ) : variant === "D" ? (
        <VariantDTopTabs ctx={ctx} />
      ) : (
        <VariantECommandFirst ctx={ctx} />
      )}

      {/* Global Command Palette (⌘K) */}
      {variant !== "M" && (
        <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
          <CommandInput placeholder="Jump to a domain, mail account, organization or action" />
          <CommandList>
            <CommandEmpty>Nothing matches.</CommandEmpty>
            <CommandGroup heading="Actions">
              {space && (
                <CommandItem
                  onSelect={() => {
                    setCommandOpen(false);
                    ctx.openCreateAccount(space.id);
                  }}
                >
                  <Glyph name="plus" />
                  Create mail account on {space.primaryDomain}
                </CommandItem>
              )}
              <CommandItem
                onSelect={() => {
                  setCommandOpen(false);
                  ctx.openAddDomain({ kind: "new-space" });
                }}
              >
                <Glyph name="globe" />
                Add a new domain
              </CommandItem>
            </CommandGroup>

            <CommandGroup heading={`Mail domains in ${org.name}`}>
              {!isSingleSpace && (
                <CommandItem
                  onSelect={() => {
                    setCommandOpen(false);
                    ctx.goOrgOverview();
                  }}
                >
                  <Glyph name="grid" />
                  Organization overview
                </CommandItem>
              )}
              {org.spaces.map((sp) => (
                <Fragment key={sp.id}>
                  <CommandItem
                    onSelect={() => {
                      setCommandOpen(false);
                      ctx.goSpaceSection(sp.id, "accounts");
                    }}
                  >
                    <StatusGlyph state={spaceStatus(sp).state} />
                    {sp.primaryDomain} · Mail accounts ({sp.accounts.length})
                  </CommandItem>
                  <CommandItem
                    onSelect={() => {
                      setCommandOpen(false);
                      ctx.goSpaceSection(sp.id, "domains");
                    }}
                  >
                    <Glyph name="globe" />
                    {sp.primaryDomain} · Domains ({sp.domains.length})
                  </CommandItem>
                  <CommandItem
                    onSelect={() => {
                      setCommandOpen(false);
                      ctx.goSpaceSection(sp.id, "settings");
                    }}
                  >
                    <Glyph name="settings" />
                    {sp.primaryDomain} · Settings
                  </CommandItem>
                </Fragment>
              ))}
            </CommandGroup>

            <CommandGroup heading="Mail accounts">
              {org.spaces.flatMap((sp) =>
                sp.accounts.map((acc) => (
                  <CommandItem
                    key={acc.address}
                    onSelect={() => {
                      setCommandOpen(false);
                      ctx.goAccountDetail(sp.id, acc.address);
                    }}
                  >
                    <Glyph name="mail" />
                    {acc.address}
                  </CommandItem>
                )),
              )}
            </CommandGroup>

            <CommandGroup heading="Switch organization">
              {orgs.map((o) => (
                <CommandItem
                  key={o.id}
                  onSelect={() => {
                    setCommandOpen(false);
                    ctx.selectOrg(o.id);
                  }}
                >
                  <Glyph name="home" />
                  {o.name} ({o.spaces.length === 1 ? "1 domain" : `${o.spaces.length} domains`})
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

      {/* Add Domain Dialog (new mail setup OR shared domain on existing setup) */}
      <Dialog open={addDomainMode !== null} onOpenChange={(o) => !o && setAddDomainMode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {addDomainMode?.kind === "add-to-space" ? "Add a shared domain" : "Add a domain"}
            </DialogTitle>
            <DialogDescription>
              {addDomainMode?.kind === "add-to-space"
                ? `This domain will share mailboxes, storage and limits with ${space?.primaryDomain}.`
                : "Creates an isolated mail setup named by this domain. It starts as a pending domain until its ownership TXT record passes."}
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
              <FieldDescription>Without www or a path.</FieldDescription>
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
              Creates an organization with its first domain as a pending domain.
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
              <FieldLabel htmlFor="new-org-domain">First domain</FieldLabel>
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
                const newOrgId = `org-${Date.now()}`;
                const newSpId = `sp-${Date.now()}`;
                const created: OrgData = {
                  id: newOrgId,
                  slug: slugifyDomain(name),
                  name,
                  ownerEmail: org.ownerEmail,
                  spaces: [
                    {
                      id: newSpId,
                      slug: slugifyDomain(dom),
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
                              label: "Inbound MX",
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
                setOrgId(newOrgId);
                setSpaceId(newSpId);
                setSelectedDomainName(dom);
                setCreateOrgOpen(false);
                setScreenAndSync("domain-detail");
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
        open={createAcctSpaceId !== null}
        onOpenChange={(o) => !o && setCreateAcctSpaceId(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create mail account</DialogTitle>
            <DialogDescription>
              Haku generates a password and shows it once. Optionally issue a single-use setup link
              so the person can choose their own password.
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
                  <Select
                    value={newAcctDomain}
                    onValueChange={(v) => setNewAcctDomain(v ?? "")}
                  >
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
                placeholder={`${createAcctSpace?.defaultAccountQuotaMb ?? 2048} (default)`}
              />
            </Field>

            <Field orientation="horizontal">
              <Checkbox
                id="new-acct-link"
                checked={newAcctWithLink}
                onCheckedChange={(c) => setNewAcctWithLink(c === true)}
              />
              <FieldLabel htmlFor="new-acct-link">
                Also create a mail account setup link (single use, 7 days)
              </FieldLabel>
            </Field>

            {newAcctWithLink && (
              <Field>
                <FieldLabel htmlFor="new-acct-email">
                  Email setup link to (optional)
                </FieldLabel>
                <Input
                  id="new-acct-email"
                  type="email"
                  value={newAcctEmail}
                  onChange={(e) => setNewAcctEmail(e.target.value)}
                  placeholder="person@other-domain.com"
                />
                <FieldDescription>
                  Used once via transactional email and never stored.
                </FieldDescription>
              </Field>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateAcctSpaceId(null)}>
              Cancel
            </Button>
            <Button disabled={!newAcctLocal.trim()} onClick={handleCreateAccountSubmit}>
              Create mail account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* One-time Credentials Dialog — closes ONLY via [ Done ] */}
      <Dialog
        open={credentialsOnce !== null}
        onOpenChange={() => {
          /* Intentionally blocked: closes only through the Done button per architecture.md */
        }}
      >
        <DialogContent showCloseButton={false} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{credentialsOnce?.title}</DialogTitle>
            <DialogDescription>
              Save these credentials now. Haku cannot display this generated password again once you
              close this dialog.
            </DialogDescription>
          </DialogHeader>
          {credentialsOnce && (
            <div className="flex flex-col gap-4">
              <CopyField label="Mail account" value={credentialsOnce.address} />
              <CopyField
                label="Generated password (shown once)"
                secret
                value={credentialsOnce.password}
              />
              {credentialsOnce.setupLink && (
                <div className="flex flex-col gap-1.5">
                  <CopyField
                    label="Mail account setup link (single use · 7 days)"
                    value={credentialsOnce.setupLink}
                  />
                  {credentialsOnce.emailedTo && (
                    <Text variant="caption" tone="success">
                      Also emailed to {credentialsOnce.emailedTo} (address was not stored).
                    </Text>
                  )}
                </div>
              )}
              <div className="border border-border bg-muted/30 p-3">
                <Text variant="heading" level={3} size="xs" tone="muted" className="mb-2">
                  Connection settings
                </Text>
                <div className="grid gap-1">
                  <Text variant="caption">
                    Host: <Text variant="code">{EDGE_HOST}</Text>
                  </Text>
                  <Text variant="caption">
                    IMAP: 993 (TLS) · SMTP: 465 (TLS) / 587 (STARTTLS) · JMAP: https://{EDGE_HOST}
                    /jmap
                  </Text>
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setCredentialsOnce(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset Password Confirm Dialog */}
      <Dialog open={resetPwTarget !== null} onOpenChange={(o) => !o && setResetPwTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset password for {resetPwTarget?.address}?</DialogTitle>
            <DialogDescription>
              Generates a new password immediately. Active mail clients will need the new password.
            </DialogDescription>
          </DialogHeader>
          <Field orientation="horizontal">
            <Checkbox
              id="reset-link"
              checked={resetWithLink}
              onCheckedChange={(c) => setResetWithLink(c === true)}
            />
            <FieldLabel htmlFor="reset-link">Also create a setup link (7 days)</FieldLabel>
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

      {/* Issue Standalone Setup Link Dialog */}
      <Dialog open={issueLinkTarget !== null} onOpenChange={(o) => !o && setIssueLinkTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create mail account setup link</DialogTitle>
            <DialogDescription>
              Lets the person using {issueLinkTarget?.address} set their own password. Single use,
              valid for 7 days, and cancels any earlier link.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="issue-link-email">Email link to (optional)</FieldLabel>
            <Input
              id="issue-link-email"
              type="email"
              value={issueLinkEmail}
              onChange={(e) => setIssueLinkEmail(e.target.value)}
              placeholder="person@other-domain.com"
            />
            <FieldDescription>Sent once and never stored.</FieldDescription>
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
                    o.id !== org.id
                      ? o
                      : {
                          ...o,
                          spaces: o.spaces.map((sp) =>
                            sp.id !== issueLinkTarget.spaceId
                              ? sp
                              : {
                                  ...sp,
                                  accounts: sp.accounts.map((a) =>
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
            <DialogTitle>Setup link ready</DialogTitle>
            <DialogDescription>
              Shown once for {issuedLinkResult?.address}. Expires in 7 days and works once.
            </DialogDescription>
          </DialogHeader>
          {issuedLinkResult && (
            <div className="flex flex-col gap-3">
              <CopyField label="Setup link" value={issuedLinkResult.url} />
              {issuedLinkResult.emailedTo && (
                <Text variant="caption" tone="success">
                  Sent to {issuedLinkResult.emailedTo} (not stored).
                </Text>
              )}
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setIssuedLinkResult(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shared Destructive AlertDialog with typed confirmation */}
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
                ? "The mailbox, credentials and every stored message will be permanently deleted."
                : deleteTarget?.kind === "domain"
                  ? "This removes the domain and its DNS routing from Haku. It cannot be undone."
                  : "This permanently deletes its domains, mail accounts and every stored message."}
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

      {/* Floating variant switcher (← / →) */}
      <PrototypeSwitcher variants={VARIANTS} current={variant} />
    </>
  );
}
