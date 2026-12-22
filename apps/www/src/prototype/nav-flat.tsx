// PROTOTYPE (#273): Variant "flat" — sidebar lists organization-wide pages, never domain names. Throwaway; never merge to main.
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
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@haku/ui/components/combobox";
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
import { RadioGroup, RadioGroupItem } from "@haku/ui/components/radio-group";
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
import { Fragment, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ApiKeysPage } from "./pages/api-keys";
import { DeploymentSettingsPage } from "./pages/deployment-settings";
import { LogsPage } from "./pages/logs";
import { MetricsPage } from "./pages/metrics";
import { SendingPage } from "./pages/sending";
import type { PageDomain } from "./pages/types";
import { UsersPage } from "./pages/users";
import { WebhooksPage } from "./pages/webhooks";

// ---------------------------------------------------------------------------
// Route & search params
// ---------------------------------------------------------------------------

interface PrototypeSearch {
  org?: string | undefined;
  screen?: string | undefined;
}

type ParsedScreen =
  | { kind: "accounts" }
  | { kind: "domains" }
  | { kind: "domain-detail"; primaryDomain: string }
  | { kind: "sending" }
  | { kind: "metrics" }
  | { kind: "logs" }
  | { kind: "api-keys" }
  | { kind: "webhooks" }
  | { kind: "users" }
  | { kind: "settings"; scope?: string | undefined }
  | { kind: "deployment-settings" };

function parseScreenParam(raw: string | undefined): ParsedScreen {
  if (!raw || raw === "accounts") return { kind: "accounts" };
  if (raw === "domains") return { kind: "domains" };
  if (raw === "sending") return { kind: "sending" };
  if (raw === "metrics") return { kind: "metrics" };
  if (raw === "logs") return { kind: "logs" };
  if (raw === "api-keys") return { kind: "api-keys" };
  if (raw === "webhooks") return { kind: "webhooks" };
  if (raw === "users") return { kind: "users" };
  if (raw === "settings") return { kind: "settings" };
  if (raw === "deployment-settings") return { kind: "deployment-settings" };
  if (raw.startsWith("domain:")) {
    const name = raw.slice("domain:".length).trim();
    if (name) return { kind: "domain-detail", primaryDomain: name };
    return { kind: "domains" };
  }
  if (raw.startsWith("settings:")) {
    const scope = raw.slice("settings:".length).trim();
    return { kind: "settings", scope: scope || undefined };
  }
  return { kind: "accounts" };
}

function serializeScreen(screen: ParsedScreen): string {
  switch (screen.kind) {
    case "accounts":
      return "accounts";
    case "domains":
      return "domains";
    case "domain-detail":
      return `domain:${screen.primaryDomain}`;
    case "sending":
      return "sending";
    case "metrics":
      return "metrics";
    case "logs":
      return "logs";
    case "api-keys":
      return "api-keys";
    case "webhooks":
      return "webhooks";
    case "users":
      return "users";
    case "settings":
      return screen.scope ? `settings:${screen.scope}` : "settings";
    case "deployment-settings":
      return "deployment-settings";
  }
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

/** One isolated group of domains, mail accounts and settings (named in the UI by its Primary Domain). */
interface DomainGroupData {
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
  groups: DomainGroupData[];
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

function makeHarborGroup(spec: {
  slug: string;
  displayName: string;
  primaryDomain: string;
  linked?: readonly string[];
  pending?: boolean;
  mxWarning?: boolean;
  quotaGb: number;
  usedGb: number;
  accounts: readonly { local: string; domain?: string; usedMb: number; lastSignIn: string }[];
}): DomainGroupData {
  const tokenBase = spec.slug.replace(/[^a-z0-9]/g, "").slice(0, 8).padEnd(8, "0");
  const makeVerifiedRecords = (dom: string, mxWarning = false): DnsRecordData[] => [
    {
      id: `hb-own-${dom}`,
      kind: "ownership",
      label: "Ownership TXT",
      type: "TXT",
      name: `_haku.${dom}`,
      expected: `haku-verification=hb_${tokenBase}`,
      found: `haku-verification=hb_${tokenBase}`,
      result: "passes",
      checkedAt: "14m ago",
    },
    {
      id: `hb-mx-${dom}`,
      kind: "mx",
      label: "MX",
      type: "MX",
      name: dom,
      expected: `10 ${EDGE_HOST}`,
      found: mxWarning ? "10 mx.legacy-host.example" : `10 ${EDGE_HOST}`,
      result: mxWarning ? "mismatched" : "passes",
      checkedAt: "14m ago",
      note: mxWarning
        ? "Inbound mail will not reach Haku until MX points here. You can still create mail accounts."
        : undefined,
    },
    makeDkimRecord(dom, "haku1", "passes"),
  ];

  const primaryDomainData: DomainData = spec.pending
    ? {
        name: spec.primaryDomain,
        isPrimary: true,
        pending: true,
        records: [
          {
            id: `hb-own-${spec.primaryDomain}`,
            kind: "ownership",
            label: "Ownership TXT",
            type: "TXT",
            name: `_haku.${spec.primaryDomain}`,
            expected: `haku-verification=hb_${tokenBase}`,
            found: null,
            result: "missing",
            checkedAt: "5m ago",
            note: "Publish this TXT record to verify ownership.",
          },
          {
            id: `hb-mx-${spec.primaryDomain}`,
            kind: "mx",
            label: "MX",
            type: "MX",
            name: spec.primaryDomain,
            expected: `10 ${EDGE_HOST}`,
            found: "10 park-mx.registrar.example",
            result: "mismatched",
            checkedAt: "5m ago",
          },
        ],
      }
    : {
        name: spec.primaryDomain,
        isPrimary: true,
        pending: false,
        records: makeVerifiedRecords(spec.primaryDomain, spec.mxWarning),
      };

  const linkedDomains: DomainData[] = (spec.linked ?? []).map((dom) => ({
    name: dom,
    isPrimary: false,
    pending: false,
    records: makeVerifiedRecords(dom),
  }));

  return {
    id: `grp-hb-${spec.slug}`,
    slug: spec.slug,
    displayName: spec.displayName,
    primaryDomain: spec.primaryDomain,
    quotaGb: spec.quotaGb,
    usedGb: spec.usedGb,
    defaultAccountQuotaMb: 2048,
    billingManaged: false,
    allowSelfDelete: false,
    domains: [primaryDomainData, ...linkedDomains],
    accounts: spec.accounts.map((a, idx) => {
      const dom = a.domain ?? spec.primaryDomain;
      return {
        address: `${a.local}@${dom}`,
        domain: dom,
        usedMb: a.usedMb,
        quotaMb: null,
        lastSignIn: a.lastSignIn,
        createdAt: "12 Nov 2026",
        received7d: 40 + idx * 24,
        sent7d: 14 + idx * 9,
        trend7d: [6, 8, 7, 10, 9, 7, 8],
        setupLinkExpiresAt: null,
      };
    }),
  };
}

export const HARBOR_GROUPS: DomainGroupData[] = [
  makeHarborGroup({
    slug: "harbor-agency",
    displayName: "Harbor Agency",
    primaryDomain: "harbor.agency",
    linked: ["mail.harbor.agency"],
    quotaGb: 20,
    usedGb: 4.2,
    accounts: [
      { local: "marta", usedMb: 1240, lastSignIn: "4m ago" },
      { local: "studio", usedMb: 780, lastSignIn: "1h ago" },
      { local: "ops", domain: "mail.harbor.agency", usedMb: 410, lastSignIn: "3h ago" },
    ],
  }),
  makeHarborGroup({
    slug: "alder-studio",
    displayName: "Alder Studio",
    primaryDomain: "alder.studio",
    quotaGb: 10,
    usedGb: 1.4,
    accounts: [
      { local: "hello", usedMb: 620, lastSignIn: "28m ago" },
      { local: "billing", usedMb: 290, lastSignIn: "2d ago" },
    ],
  }),
  makeHarborGroup({
    slug: "brine-co",
    displayName: "Brine Co",
    primaryDomain: "brine.co",
    quotaGb: 10,
    usedGb: 1.1,
    accounts: [
      { local: "team", usedMb: 540, lastSignIn: "2h ago" },
      { local: "press", usedMb: 180, lastSignIn: "5d ago" },
    ],
  }),
  makeHarborGroup({
    slug: "cairn-design",
    displayName: "Cairn Design",
    primaryDomain: "cairn.design",
    quotaGb: 10,
    usedGb: 0.7,
    accounts: [{ local: "info", usedMb: 430, lastSignIn: "1d ago" }],
  }),
  makeHarborGroup({
    slug: "driftwood-press",
    displayName: "Driftwood Press",
    primaryDomain: "driftwood.press",
    linked: ["news.driftwood.press"],
    quotaGb: 15,
    usedGb: 2.6,
    accounts: [
      { local: "editor", usedMb: 910, lastSignIn: "19m ago" },
      { local: "dispatch", domain: "news.driftwood.press", usedMb: 520, lastSignIn: "6h ago" },
    ],
  }),
  makeHarborGroup({
    slug: "estuary-io",
    displayName: "Estuary",
    primaryDomain: "estuary.io",
    quotaGb: 10,
    usedGb: 1.8,
    accounts: [
      { local: "ops", usedMb: 860, lastSignIn: "42m ago" },
      { local: "support", usedMb: 490, lastSignIn: "3h ago" },
    ],
  }),
  makeHarborGroup({
    slug: "fjord-works",
    displayName: "Fjord Works",
    primaryDomain: "fjord.works",
    quotaGb: 10,
    usedGb: 0.5,
    accounts: [{ local: "hello", usedMb: 310, lastSignIn: "1d ago" }],
  }),
  makeHarborGroup({
    slug: "gale-media",
    displayName: "Gale Media",
    primaryDomain: "gale.media",
    mxWarning: true,
    quotaGb: 10,
    usedGb: 1.3,
    accounts: [
      { local: "desk", usedMb: 740, lastSignIn: "50m ago" },
      { local: "tips", usedMb: 260, lastSignIn: "4d ago" },
    ],
  }),
  makeHarborGroup({
    slug: "kelp-supply",
    displayName: "Kelp Supply",
    primaryDomain: "kelp.supply",
    quotaGb: 10,
    usedGb: 0.9,
    accounts: [{ local: "orders", usedMb: 590, lastSignIn: "2h ago" }],
  }),
  makeHarborGroup({
    slug: "lantern-fm",
    displayName: "Lantern FM",
    primaryDomain: "lantern.fm",
    quotaGb: 10,
    usedGb: 0.8,
    accounts: [{ local: "host", usedMb: 480, lastSignIn: "8h ago" }],
  }),
  makeHarborGroup({
    slug: "mooring-dev",
    displayName: "Mooring",
    primaryDomain: "mooring.dev",
    quotaGb: 10,
    usedGb: 1.5,
    accounts: [
      { local: "ci", usedMb: 670, lastSignIn: "15m ago" },
      { local: "security", usedMb: 340, lastSignIn: "1d ago" },
    ],
  }),
  makeHarborGroup({
    slug: "tidepool-org",
    displayName: "Tidepool",
    primaryDomain: "tidepool.org",
    pending: true,
    quotaGb: 5,
    usedGb: 0,
    accounts: [],
  }),
];

const INITIAL_ORGS: OrgData[] = [
  {
    id: "org-northwind",
    slug: "northwind",
    name: "Northwind Labs",
    ownerEmail: "ada@northwind.io",
    groups: [
      {
        id: "grp-nw-main",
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
        id: "grp-nw-studio",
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
        id: "grp-nw-pending",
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
    groups: [
      {
        id: "grp-acme-main",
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
    id: "org-solstice",
    slug: "solstice",
    name: "Solstice Inc",
    ownerEmail: "ops@solstice.example",
    groups: [],
  },
  {
    id: "org-harbor",
    slug: "harbor",
    name: "Harbor Agency",
    ownerEmail: "marta@harbor.agency",
    groups: HARBOR_GROUPS,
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

function groupStatus(group: DomainGroupData): { state: StatusState; label: string } {
  const primary = group.domains.find((d) => d.isPrimary) ?? group.domains[0];
  if (!primary) return { state: "neutral", label: "No domain" };
  if (primary.pending) return { state: "warning", label: "Pending" };
  if (group.domains.some((d) => d.pending)) return { state: "warning", label: "Pending domain" };
  if (group.domains.some((d) => d.records.some((r) => r.result === "missing"))) {
    return { state: "error", label: "Action needed" };
  }
  if (
    group.domains.some((d) =>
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
  hint?: string | undefined;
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
  headingLevel = 2,
  children,
}: {
  title: string;
  hint?: string | undefined;
  divided?: boolean;
  headingLevel?: 2 | 3;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-8">
      {divided && <Divider color="var(--foreground)" strength={0.3} decorative />}
      <div className="grid gap-6 md:grid-cols-rail">
        <div className="flex flex-col gap-1">
          <Text variant="heading" level={headingLevel} size="xs">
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

function RecordCards({
  records,
  isChecking,
}: {
  records: DnsRecordData[];
  isChecking: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      {records.map((rec) => {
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
    currentOrg.groups.length === 1 ? currentOrg.groups[0]?.primaryDomain : undefined;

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

function DomainCombobox({
  id,
  items,
  value,
  onValueChange,
  placeholder,
  emptyLabel = "No domain matches.",
  showClear = false,
  ariaLabel,
  className,
}: {
  id?: string | undefined;
  items: readonly string[];
  value: string | null;
  onValueChange: (next: string | null) => void;
  placeholder: string;
  emptyLabel?: string | undefined;
  showClear?: boolean | undefined;
  ariaLabel: string;
  className?: string | undefined;
}) {
  return (
    <Combobox items={items} value={value} onValueChange={onValueChange} autoHighlight>
      <ComboboxInput
        id={id}
        placeholder={placeholder}
        aria-label={ariaLabel}
        showClear={showClear}
        className={className}
      />
      <ComboboxContent>
        <ComboboxEmpty>{emptyLabel}</ComboboxEmpty>
        <ComboboxList>
          {(item: string) => (
            <ComboboxItem key={item} value={item}>
              {item}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

// ---------------------------------------------------------------------------
// Console Controller Types
// ---------------------------------------------------------------------------

interface ConsoleCtx {
  orgs: OrgData[];
  org: OrgData;
  screen: ParsedScreen;
  checkingDomain: string | null;
  expandedLinkedDomain: string | null;
  setExpandedLinkedDomain: (domainName: string | null) => void;
  selectOrg: (orgSlug: string) => void;
  goAccounts: () => void;
  goDomains: () => void;
  goPrimaryDomain: (primaryDomain: string, expandLinked?: string | null) => void;
  goSending: () => void;
  goMetrics: () => void;
  goLogs: () => void;
  goApiKeys: () => void;
  goWebhooks: () => void;
  goUsers: () => void;
  goSettings: (scope?: string) => void;
  goDeploymentSettings: () => void;
  openAddDomain: (opts?: { mode?: "separate" | "link" | undefined; targetGroupId?: string | undefined }) => void;
  openCreateAccount: (preselectedDomain?: string) => void;
  openAccountStats: (groupId: string, address: string) => void;
  openAccountQuota: (groupId: string, address: string) => void;
  openResetPassword: (groupId: string, address: string) => void;
  openIssueSetupLink: (groupId: string, address: string) => void;
  openDeleteAccount: (groupId: string, address: string) => void;
  openDeleteDomain: (groupId: string, domainName: string) => void;
  openDeleteGroup: (groupId: string) => void;
  openCommandPalette: () => void;
  openCreateOrg: () => void;
  checkDomainRecords: (groupId: string, domainName: string) => void;
  makePrimaryDomain: (groupId: string, domainName: string) => void;
  updateOrgSettings: (patch: { name: string; slug: string }) => void;
  updateGroupSettings: (
    groupId: string,
    patch: Partial<
      Pick<
        DomainGroupData,
        "displayName" | "slug" | "quotaGb" | "defaultAccountQuotaMb" | "allowSelfDelete"
      >
    >,
  ) => void;
}

// ---------------------------------------------------------------------------
// Screen 1: Mail Accounts (organization-wide)
// ---------------------------------------------------------------------------

function MailAccountsScreen({ ctx }: { ctx: ConsoleCtx }) {
  const [query, setQuery] = useState("");
  const [domainFilter, setDomainFilter] = useState("all");

  const allDomains = useMemo(
    () =>
      ctx.org.groups.flatMap((g) =>
        g.domains.map((d) => ({ group: g, domain: d })),
      ),
    [ctx.org.groups],
  );

  const admittedDomains = useMemo(
    () => allDomains.filter((entry) => !entry.domain.pending),
    [allDomains],
  );

  const allAccounts = useMemo(
    () =>
      ctx.org.groups
        .flatMap((g) =>
          g.accounts.map((acc) => ({
            group: g,
            account: acc,
          })),
        )
        .sort((a, b) => a.account.address.localeCompare(b.account.address)),
    [ctx.org.groups],
  );

  const activeDomainFilter =
    domainFilter !== "all" && admittedDomains.some((entry) => entry.domain.name === domainFilter)
      ? domainFilter
      : "all";

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allAccounts.filter(({ account }) => {
      const matchesQuery = q === "" || account.address.toLowerCase().includes(q);
      const matchesDomain = activeDomainFilter === "all" || account.domain === activeDomainFilter;
      return matchesQuery && matchesDomain;
    });
  }, [allAccounts, activeDomainFilter, query]);

  const isFiltered = query.trim() !== "" || activeDomainFilter !== "all";
  const showDomainFilter = admittedDomains.length > 1;
  const preselectedDomain = activeDomainFilter !== "all" ? activeDomainFilter : undefined;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Mail accounts</PageHeaderTitle>
          </div>
          {admittedDomains.length > 0 && (
            <PageHeaderActions>
              <Button onClick={() => ctx.openCreateAccount(preselectedDomain)}>
                <Glyph name="plus" data-icon="inline-start" />
                Create mail account
              </Button>
            </PageHeaderActions>
          )}
        </PageHeaderRow>
      </PageHeader>

      {ctx.org.groups.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt variant="domains" />
          <EmptyHeader>
            <EmptyTitle>No domains yet</EmptyTitle>
            <EmptyDescription>
              Add a domain to start creating mail accounts and receiving mail.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.openAddDomain({ mode: "separate" })}>
              <Glyph name="plus" data-icon="inline-start" />
              Add domain
            </Button>
          </EmptyContent>
        </Empty>
      ) : admittedDomains.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt variant="domains" />
          <EmptyHeader>
            <EmptyTitle>
              {ctx.org.groups.length === 1
                ? `Verify ${ctx.org.groups[0]!.primaryDomain} first`
                : "Verify a domain first"}
            </EmptyTitle>
            <EmptyDescription>
              Publish the ownership TXT record before creating mail accounts.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              onClick={() =>
                ctx.org.groups.length === 1
                  ? ctx.goPrimaryDomain(ctx.org.groups[0]!.primaryDomain)
                  : ctx.goDomains()
              }
            >
              View required records
            </Button>
          </EmptyContent>
        </Empty>
      ) : allAccounts.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt variant="mail" />
          <EmptyHeader>
            <EmptyTitle>No mail accounts yet</EmptyTitle>
            <EmptyDescription>
              {admittedDomains.length === 1
                ? `Create a mail account to send and receive mail at ${admittedDomains[0]!.domain.name}.`
                : "Create a mail account to send and receive mail across your verified domains."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.openCreateAccount(preselectedDomain)}>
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
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by address"
                aria-label="Filter by address"
              />
            </div>
            {showDomainFilter &&
              (admittedDomains.length > 5 ? (
                <DomainCombobox
                  items={admittedDomains.map(({ domain }) => domain.name)}
                  value={activeDomainFilter === "all" ? null : activeDomainFilter}
                  onValueChange={(v) => setDomainFilter(v ?? "all")}
                  placeholder="All domains"
                  ariaLabel="Filter by domain"
                  showClear
                  className="w-56"
                />
              ) : (
                <Select
                  value={activeDomainFilter}
                  onValueChange={(v) => setDomainFilter(v ?? "all")}
                >
                  <SelectTrigger className="w-52" aria-label="Filter by domain">
                    <SelectValue>
                      {activeDomainFilter === "all" ? "All domains" : activeDomainFilter}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All domains</SelectItem>
                    {admittedDomains.map(({ domain }) => (
                      <SelectItem key={domain.name} value={domain.name}>
                        {domain.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ))}
            {isFiltered && (
              <Text variant="caption" numeric>
                {filtered.length} of {allAccounts.length}
              </Text>
            )}
          </div>

          {filtered.length === 0 ? (
            <Empty className="border border-dashed border-border p-8">
              <EmptyHeader>
                <EmptyTitle>No mail accounts match</EmptyTitle>
                <EmptyDescription>
                  {query.trim()
                    ? `No mail account matches "${query.trim()}".`
                    : `No mail accounts on ${activeDomainFilter} yet.`}
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setQuery("");
                      setDomainFilter("all");
                    }}
                  >
                    Clear filter
                  </Button>
                  {activeDomainFilter !== "all" && !query.trim() && (
                    <Button onClick={() => ctx.openCreateAccount(activeDomainFilter)}>
                      <Glyph name="plus" data-icon="inline-start" />
                      Create mail account
                    </Button>
                  )}
                </div>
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
              {filtered.map(({ group, account }) => {
                const effectiveQuota = account.quotaMb ?? group.defaultAccountQuotaMb;
                return (
                  <LedgerRow key={account.address}>
                    <LedgerCell>
                      <div className="flex items-center gap-2">
                        <Text render={<span className="truncate" />} tone="foreground">
                          {account.address}
                        </Text>
                        {account.setupLinkExpiresAt && (
                          <Badge variant="outline">Setup link</Badge>
                        )}
                      </div>
                    </LedgerCell>
                    <LedgerCell>
                      <div className="flex flex-col gap-1">
                        <Text variant="caption" numeric>
                          {formatMb(account.usedMb)} / {formatMb(effectiveQuota)}
                        </Text>
                        <ProgressBar
                          label={`Storage for ${account.address}`}
                          hideLabel
                          value={account.usedMb}
                          max={effectiveQuota}
                          color={
                            account.usedMb / effectiveQuota > 0.85
                              ? "var(--warning)"
                              : "var(--foreground)"
                          }
                        />
                      </div>
                    </LedgerCell>
                    <Text
                      render={<LedgerCell />}
                      size="sm"
                      tone={account.lastSignIn === "never" ? "warning" : "muted"}
                    >
                      {account.lastSignIn}
                    </Text>
                    <LedgerActions>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="outline"
                              size="icon-sm"
                              aria-label={`Actions for ${account.address}`}
                            />
                          }
                        >
                          <Glyph name="more-vertical" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() => ctx.openAccountStats(group.id, account.address)}
                          >
                            Statistics
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => ctx.openAccountQuota(group.id, account.address)}
                          >
                            Change storage quota
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => ctx.openIssueSetupLink(group.id, account.address)}
                          >
                            Create setup link
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => ctx.openResetPassword(group.id, account.address)}
                          >
                            Reset password
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => ctx.openDeleteAccount(group.id, account.address)}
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

// ---------------------------------------------------------------------------
// Screen 2: Domains (Primary Domains with nested linked secondary domains)
// ---------------------------------------------------------------------------

function LinkedDomainInlinePanel({
  ctx,
  group,
  domain,
}: {
  ctx: ConsoleCtx;
  group: DomainGroupData;
  domain: DomainData;
}) {
  const isChecking = ctx.checkingDomain === domain.name;
  const accountsOnDomain = group.accounts.filter((a) => a.domain === domain.name).length;
  const canDelete = accountsOnDomain === 0;

  return (
    <div className="flex flex-col gap-4 border-b border-border bg-muted/20 px-4 py-4 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <Text size="xs" tone="foreground">
            {domain.name} · Linked to {group.primaryDomain}
          </Text>
          <Text variant="caption">
            Shares mail accounts, storage quota and settings with {group.primaryDomain}.
          </Text>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={isChecking}
            onClick={() => ctx.checkDomainRecords(group.id, domain.name)}
          >
            <Glyph name="refresh" data-icon="inline-start" />
            {isChecking ? "Checking…" : "Check now"}
          </Button>
          {!domain.pending && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => ctx.makePrimaryDomain(group.id, domain.name)}
            >
              Make primary
            </Button>
          )}
          <Button
            variant="destructive"
            size="sm"
            disabled={!canDelete}
            title={
              !canDelete
                ? `Remove its ${accountsOnDomain} mail ${accountsOnDomain === 1 ? "account" : "accounts"} first.`
                : undefined
            }
            onClick={() => ctx.openDeleteDomain(group.id, domain.name)}
          >
            Delete domain
          </Button>
        </div>
      </div>

      {!canDelete && (
        <Text variant="caption" tone="warning">
          Remove its {accountsOnDomain} mail {accountsOnDomain === 1 ? "account" : "accounts"} before
          deleting {domain.name}.
        </Text>
      )}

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

      <RecordCards records={domain.records} isChecking={isChecking} />
    </div>
  );
}

function DomainsScreen({ ctx }: { ctx: ConsoleCtx }) {
  const [expandedLinked, setExpandedLinked] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const totalDomainCount = useMemo(
    () => ctx.org.groups.reduce((acc, g) => acc + g.domains.length, 0),
    [ctx.org.groups],
  );

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return ctx.org.groups.map((group) => ({
        group,
        primary: group.domains.find((d) => d.isPrimary) ?? group.domains[0],
        linked: group.domains.filter((d) => !d.isPrimary),
      }));
    }
    return ctx.org.groups
      .map((group) => {
        const primary = group.domains.find((d) => d.isPrimary) ?? group.domains[0];
        if (!primary) return null;
        const primaryMatches = primary.name.toLowerCase().includes(q);
        const linked = group.domains.filter((d) => !d.isPrimary);
        const matchingLinked = linked.filter((d) => d.name.toLowerCase().includes(q));
        if (!primaryMatches && matchingLinked.length === 0) return null;
        return {
          group,
          primary,
          linked: primaryMatches ? linked : matchingLinked,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }, [ctx.org.groups, query]);

  const showSearch = totalDomainCount > 3;
  const isFiltered = query.trim() !== "";
  const visibleDomainCount = filteredGroups.reduce(
    (acc, entry) => acc + (entry.primary ? 1 : 0) + entry.linked.length,
    0,
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Domains</PageHeaderTitle>
            {ctx.org.groups.length > 0 && (
              <PageHeaderDescription>
                Each primary domain has isolated mail accounts, storage and settings. Linked domains
                share them with their primary domain.
              </PageHeaderDescription>
            )}
          </div>
          <PageHeaderActions>
            {ctx.org.groups.length > 0 && (
              <Button
                variant="outline"
                onClick={() =>
                  ctx.openAddDomain({
                    mode: "link",
                    targetGroupId: ctx.org.groups[0]?.id,
                  })
                }
              >
                Link domain
              </Button>
            )}
            <Button onClick={() => ctx.openAddDomain({ mode: "separate" })}>
              <Glyph name="plus" data-icon="inline-start" />
              Add domain
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      {ctx.org.groups.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt variant="domains" />
          <EmptyHeader>
            <EmptyTitle>No domains yet</EmptyTitle>
            <EmptyDescription>
              Add a domain to start creating mail accounts and receiving mail.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.openAddDomain({ mode: "separate" })}>
              <Glyph name="plus" data-icon="inline-start" />
              Add domain
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          {showSearch && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-48 flex-1">
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter by domain"
                  aria-label="Filter by domain"
                />
              </div>
              {isFiltered && (
                <Text variant="caption" numeric>
                  {visibleDomainCount} of {totalDomainCount}
                </Text>
              )}
            </div>
          )}

          {filteredGroups.length === 0 ? (
            <Empty className="border border-dashed border-border p-8">
              <EmptyHeader>
                <EmptyTitle>No domains match</EmptyTitle>
                <EmptyDescription>
                  No domain matches "{query.trim()}".
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setQuery("")}>
                  Clear filter
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <Ledger columns="1.6fr 10rem 6rem 7rem 2rem" minWidth="42rem">
              <LedgerHeader>
                <Text render={<span />} size="xs" tone="muted">
                  Domain
                </Text>
                <Text render={<span />} size="xs" tone="muted">
                  Status
                </Text>
                <Text render={<span />} size="xs" tone="muted">
                  Accounts
                </Text>
                <Text render={<span />} size="xs" tone="muted">
                  Record checks
                </Text>
                <span />
              </LedgerHeader>

              {filteredGroups.map(({ group, primary, linked }) => {
                if (!primary) return null;
                const primaryStatus = domainStatus(primary);
                const primaryPassing = primary.records.filter((r) => r.result === "passes").length;
                const primaryAccountCount = group.accounts.filter(
                  (a) => a.domain === primary.name,
                ).length;

                return (
                  <Fragment key={group.id}>
                    <LedgerRow
                      tabIndex={0}
                      onClick={() => ctx.goPrimaryDomain(primary.name)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          ctx.goPrimaryDomain(primary.name);
                        }
                      }}
                      className="focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    >
                      <LedgerCell>
                        <div className="flex items-center gap-2">
                          <Text render={<span className="truncate" />} tone="foreground">
                            {primary.name}
                          </Text>
                          {linked.length > 0 && <Badge variant="secondary">Primary</Badge>}
                          {primary.pending && <Badge variant="outline">Pending</Badge>}
                        </div>
                      </LedgerCell>
                      <LedgerCell>
                        <StatusMark state={primaryStatus.state}>{primaryStatus.label}</StatusMark>
                      </LedgerCell>
                      <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
                        {primaryAccountCount}
                      </Text>
                      <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
                        {primaryPassing} of {primary.records.length}
                      </Text>
                      <Text render={<span className="inline-flex justify-end" />} size="sm" tone="muted">
                        <Glyph name="caret-right" />
                      </Text>
                    </LedgerRow>

                    {linked.map((dom) => {
                      const st = domainStatus(dom);
                      const passing = dom.records.filter((r) => r.result === "passes").length;
                      const count = group.accounts.filter((a) => a.domain === dom.name).length;
                      const isOpen = expandedLinked === dom.name;

                      return (
                        <Fragment key={dom.name}>
                          <LedgerRow
                            tabIndex={0}
                            aria-expanded={isOpen}
                            onClick={() => setExpandedLinked(isOpen ? null : dom.name)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setExpandedLinked(isOpen ? null : dom.name);
                              }
                            }}
                            className={cn(
                              "bg-muted/15 focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
                              isOpen && "bg-muted/30",
                            )}
                          >
                            <LedgerCell>
                              <div className="flex items-center gap-2 pl-4">
                                <Text variant="caption" render={<span aria-hidden />}>
                                  └
                                </Text>
                                <Text render={<span className="truncate" />} size="sm" tone="foreground">
                                  {dom.name}
                                </Text>
                                <Text variant="caption" render={<span className="shrink-0" />}>
                                  Linked
                                </Text>
                                {dom.pending && <Badge variant="outline">Pending</Badge>}
                              </div>
                            </LedgerCell>
                            <LedgerCell>
                              <StatusMark state={st.state}>{st.label}</StatusMark>
                            </LedgerCell>
                            <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
                              {count}
                            </Text>
                            <Text render={<LedgerCell />} size="sm" tone="muted" numeric>
                              {passing} of {dom.records.length}
                            </Text>
                            <Text
                              render={<span className="inline-flex justify-end" />}
                              size="xs"
                              tone="muted"
                            >
                              <Glyph name={isOpen ? "chevron-up" : "chevron-down"} />
                            </Text>
                          </LedgerRow>

                          {isOpen && (
                            <LinkedDomainInlinePanel ctx={ctx} group={group} domain={dom} />
                          )}
                        </Fragment>
                      );
                    })}
                  </Fragment>
                );
              })}
            </Ledger>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Screen 2b: Primary Domain Detail Page (holds Primary + its Linked Domains)
// ---------------------------------------------------------------------------

function PrimaryDomainDetailScreen({
  ctx,
  group,
  dialogOpen,
}: {
  ctx: ConsoleCtx;
  group: DomainGroupData;
  dialogOpen: boolean;
}) {
  const primary = group.domains.find((d) => d.isPrimary) ?? group.domains[0];
  const linked = group.domains.filter((d) => !d.isPrimary);

  useEffect(() => {
    if (dialogOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        ctx.goDomains();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ctx, dialogOpen]);

  if (!primary) return null;

  const isCheckingPrimary = ctx.checkingDomain === primary.name;
  const accountsOnPrimary = group.accounts.filter((a) => a.domain === primary.name).length;
  const hasLinkedDomains = linked.length > 0;
  const canDeletePrimary = accountsOnPrimary === 0 && !hasLinkedDomains;
  const deleteBlockReason =
    accountsOnPrimary > 0
      ? `Remove its ${accountsOnPrimary} mail ${accountsOnPrimary === 1 ? "account" : "accounts"} first.`
      : hasLinkedDomains
        ? "Make a linked domain primary first."
        : null;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink
                render={
                  <button type="button" onClick={ctx.goDomains}>
                    <Text render={<span />} size="xs">
                      Domains
                    </Text>
                  </button>
                }
              />
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{primary.name}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <PageHeaderRow>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <PageHeaderTitle>{primary.name}</PageHeaderTitle>
              {primary.pending && <Badge variant="outline">Pending domain</Badge>}
            </div>
            <PageHeaderDescription>
              {hasLinkedDomains
                ? `Primary domain · Shares mail accounts, storage quota and settings with ${linked.length} linked ${linked.length === 1 ? "domain" : "domains"}.`
                : "Publish these required records at your DNS provider."}
            </PageHeaderDescription>
          </div>
          <PageHeaderActions>
            <Button
              variant="outline"
              disabled={isCheckingPrimary}
              onClick={() => ctx.checkDomainRecords(group.id, primary.name)}
            >
              <Glyph name="refresh" data-icon="inline-start" />
              {isCheckingPrimary ? "Checking…" : "Check now"}
            </Button>
          </PageHeaderActions>
        </PageHeaderRow>
      </PageHeader>

      {isCheckingPrimary && (
        <ProgressBar label="Running record checks" value={null} color="var(--foreground)" />
      )}

      {primary.pending && (
        <Steps current={domainSetupStep(primary)} aria-label="Domain verification">
          <Step label="Add domain" />
          <Step label="Publish records" />
          <Step label="Verify ownership" />
          <Step label="Ready" />
        </Steps>
      )}

      <Section title="Required records">
        <RecordCards records={primary.records} isChecking={isCheckingPrimary} />
      </Section>

      <Section
        title="Linked domains"
        hint={`Domains sharing mail accounts, storage quota and settings with ${primary.name}.`}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => ctx.openAddDomain({ mode: "link", targetGroupId: group.id })}
          >
            <Glyph name="plus" data-icon="inline-start" />
            Link domain
          </Button>
        }
      >
        {linked.length === 0 ? (
          <Card className="px-4 py-4">
            <Text variant="caption">
              No linked domains. Link another domain here if it should share mail accounts, storage
              and settings with {primary.name}.
            </Text>
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {linked.map((dom) => {
              const st = domainStatus(dom);
              const passing = dom.records.filter((r) => r.result === "passes").length;
              const isCheckingDom = ctx.checkingDomain === dom.name;
              const domAccounts = group.accounts.filter((a) => a.domain === dom.name).length;
              const canDeleteDom = domAccounts === 0;
              const isOpen = ctx.expandedLinkedDomain === dom.name;

              return (
                <Collapsible
                  key={dom.name}
                  open={isOpen}
                  onOpenChange={(next) => ctx.setExpandedLinkedDomain(next ? dom.name : null)}
                >
                  <Card className="gap-0 py-0">
                    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring">
                        <Text render={<span className="inline-flex shrink-0" />} size="xs" tone="muted">
                          <Glyph name={isOpen ? "chevron-down" : "caret-right"} />
                        </Text>
                        <Text render={<span className="truncate" />} size="sm" tone="foreground">
                          {dom.name}
                        </Text>
                        {dom.pending && <Badge variant="outline">Pending</Badge>}
                        <StatusMark state={st.state}>{st.label}</StatusMark>
                        <Text variant="caption" numeric className="hidden sm:inline">
                          {passing} of {dom.records.length}
                        </Text>
                      </CollapsibleTrigger>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isCheckingDom}
                          onClick={() => ctx.checkDomainRecords(group.id, dom.name)}
                        >
                          <Glyph name="refresh" data-icon="inline-start" />
                          {isCheckingDom ? "Checking…" : "Check now"}
                        </Button>
                        {!dom.pending && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => ctx.makePrimaryDomain(group.id, dom.name)}
                          >
                            Make primary
                          </Button>
                        )}
                      </div>
                    </div>

                    <CollapsibleContent>
                      <div className="flex flex-col gap-4 border-t border-border bg-muted/15 px-4 py-4">
                        {isCheckingDom && (
                          <ProgressBar
                            label={`Running record checks for ${dom.name}`}
                            value={null}
                            color="var(--foreground)"
                          />
                        )}
                        {dom.pending && (
                          <Steps
                            current={domainSetupStep(dom)}
                            aria-label={`Verification for ${dom.name}`}
                          >
                            <Step label="Add domain" />
                            <Step label="Publish records" />
                            <Step label="Verify ownership" />
                            <Step label="Ready" />
                          </Steps>
                        )}
                        <RecordCards records={dom.records} isChecking={isCheckingDom} />
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                          <Text variant="caption" tone={canDeleteDom ? "muted" : "warning"}>
                            {canDeleteDom
                              ? `Removes ${dom.name} and its DNS routing.`
                              : `Remove its ${domAccounts} mail ${domAccounts === 1 ? "account" : "accounts"} first.`}
                          </Text>
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={!canDeleteDom}
                            onClick={() => ctx.openDeleteDomain(group.id, dom.name)}
                          >
                            Delete domain
                          </Button>
                        </div>
                      </div>
                    </CollapsibleContent>
                  </Card>
                </Collapsible>
              );
            })}
          </div>
        )}
      </Section>

      <SettingsGroup
        title="Danger zone"
        hint={
          !hasLinkedDomains
            ? "Deleting the last domain removes all mail accounts and mail."
            : undefined
        }
        divided
      >
        <Card className="gap-0 border-destructive/40 py-0">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />}>Delete {primary.name}</Text>
              <Text variant="caption" tone={deleteBlockReason ? "warning" : "muted"}>
                {deleteBlockReason ??
                  (!hasLinkedDomains
                    ? "Removes this domain, its mail accounts and stored mail."
                    : "Removes this domain and its DNS routing.")}
              </Text>
            </div>
            <Button
              variant="destructive"
              disabled={!canDeletePrimary}
              onClick={() => ctx.openDeleteDomain(group.id, primary.name)}
            >
              Delete domain
            </Button>
          </div>
        </Card>
      </SettingsGroup>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Screen 3: Settings (Organization + per-Primary-Domain settings)
// ---------------------------------------------------------------------------

function DomainGroupSettingsFields({
  ctx,
  group,
  headingLevel,
  firstDivided,
}: {
  ctx: ConsoleCtx;
  group: DomainGroupData;
  headingLevel: 2 | 3;
  firstDivided: boolean;
}) {
  const [name, setName] = useState(group.displayName);
  const [slug, setSlug] = useState(group.slug);
  const [quotaGb, setQuotaGb] = useState(String(group.quotaGb));
  const [defaultMb, setDefaultMb] = useState(String(group.defaultAccountQuotaMb));

  const slugChanged = slug.trim() !== group.slug;
  const idPrefix = `grp-${group.id}`;

  return (
    <div className="flex flex-col gap-8">
      <SettingsGroup
        title="Address"
        hint="Used in URLs, the management API and the CLI."
        divided={firstDivided}
        headingLevel={headingLevel}
      >
        <Card className="gap-4 px-4 py-4">
          <Field>
            <FieldLabel htmlFor={`${idPrefix}-name`}>Name</FieldLabel>
            <Input
              id={`${idPrefix}-name`}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${idPrefix}-slug`}>Slug</FieldLabel>
            <Input
              id={`${idPrefix}-slug`}
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
            />
            <FieldDescription>
              /{ctx.org.slug}/{slug || group.slug}
            </FieldDescription>
          </Field>
          {slugChanged && (
            <Alert variant="warning">
              <AlertTitle>Changing the slug breaks existing links</AlertTitle>
              <AlertDescription>
                Old slugs are not redirected. Links, scripts and CLI commands using {group.slug}{" "}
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
                ctx.updateGroupSettings(group.id, {
                  displayName: name.trim() || group.primaryDomain,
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
        headingLevel={headingLevel}
      >
        <Card className="gap-4 px-4 py-4">
          <Field>
            <FieldLabel htmlFor={`${idPrefix}-quota`}>Total storage quota (GB)</FieldLabel>
            <Input
              id={`${idPrefix}-quota`}
              inputMode="numeric"
              value={quotaGb}
              disabled={group.billingManaged}
              onChange={(e) => setQuotaGb(e.target.value)}
            />
            <FieldDescription>
              {group.billingManaged
                ? "Managed by your billing plan."
                : `${group.usedGb.toFixed(1)} of ${group.quotaGb} GB used.`}
            </FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor={`${idPrefix}-default-mb`}>Default per mail account (MB)</FieldLabel>
            <Input
              id={`${idPrefix}-default-mb`}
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
                if (!group.billingManaged && (!Number.isFinite(parsedGb) || parsedGb < 1)) {
                  toast.error("Enter a total storage quota of at least 1 GB.");
                  return;
                }
                if (!Number.isFinite(parsedMb) || parsedMb < 64) {
                  toast.error("Default mail account quota must be at least 64 MB.");
                  return;
                }
                ctx.updateGroupSettings(group.id, {
                  quotaGb: group.billingManaged ? group.quotaGb : parsedGb,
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
        headingLevel={headingLevel}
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
              aria-label={`Allow mail accounts on ${group.primaryDomain} to delete themselves`}
              checked={group.allowSelfDelete}
              onCheckedChange={(checked) =>
                ctx.updateGroupSettings(group.id, { allowSelfDelete: checked })
              }
            />
          </div>
        </Card>
      </SettingsGroup>

      <SettingsGroup
        title="Danger zone"
        hint="Permanent and cannot be undone."
        divided
        headingLevel={headingLevel}
      >
        <Card className="gap-0 border-destructive/50 py-0">
          <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
            <div className="flex flex-col gap-1">
              <Text render={<span />}>Delete {group.primaryDomain}</Text>
              <Text variant="caption">
                Deletes {group.domains.length}{" "}
                {group.domains.length === 1 ? "domain" : "domains"}, {group.accounts.length} mail{" "}
                {group.accounts.length === 1 ? "account" : "accounts"} and all stored mail.
              </Text>
            </div>
            <Button variant="destructive" onClick={() => ctx.openDeleteGroup(group.id)}>
              Delete {group.primaryDomain}
            </Button>
          </div>
        </Card>
      </SettingsGroup>
    </div>
  );
}

function OrganizationSettingsFields({ ctx }: { ctx: ConsoleCtx }) {
  const [orgName, setOrgName] = useState(ctx.org.name);
  const [orgSlug, setOrgSlug] = useState(ctx.org.slug);
  const orgSlugChanged = orgSlug.trim() !== ctx.org.slug;

  return (
    <SettingsGroup title="Organization" hint="Applies across this organization.">
      <Card className="gap-4 px-4 py-4">
        <Field>
          <FieldLabel htmlFor="org-name">Organization name</FieldLabel>
          <Input id="org-name" value={orgName} onChange={(e) => setOrgName(e.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="org-slug">Organization slug</FieldLabel>
          <Input
            id="org-slug"
            value={orgSlug}
            onChange={(e) => setOrgSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
          />
          <FieldDescription>/{orgSlug || ctx.org.slug}</FieldDescription>
        </Field>
        {orgSlugChanged && (
          <Alert variant="warning">
            <AlertTitle>Changing the slug breaks existing links</AlertTitle>
            <AlertDescription>
              Old slugs are not redirected. Bookmarks, scripts and CLI commands using {ctx.org.slug}{" "}
              will stop working.
            </AlertDescription>
          </Alert>
        )}
        <div className="flex justify-end">
          <Button
            variant="outline"
            onClick={() => {
              const cleanName = orgName.trim();
              const cleanSlug = orgSlug.trim();
              if (!cleanName || !cleanSlug) {
                toast.error("Organization name and slug cannot be empty.");
                return;
              }
              ctx.updateOrgSettings({ name: cleanName, slug: cleanSlug });
            }}
          >
            Save
          </Button>
        </div>
      </Card>
    </SettingsGroup>
  );
}

function SettingsScreen({
  ctx,
  selectedScope,
}: {
  ctx: ConsoleCtx;
  selectedScope?: string | undefined;
}) {
  const isMultiDomain = ctx.org.groups.length > 1;
  const useSearchablePicker = ctx.org.groups.length > 5;

  const activeScope = useMemo(() => {
    if (!isMultiDomain) return "organization";
    if (!selectedScope || selectedScope === "organization") return "organization";
    const match = ctx.org.groups.find((g) => g.primaryDomain === selectedScope);
    return match ? match.primaryDomain : "organization";
  }, [ctx.org.groups, isMultiDomain, selectedScope]);

  const activeGroup = useMemo(() => {
    if (ctx.org.groups.length === 1) return ctx.org.groups[0] ?? null;
    if (activeScope === "organization") return null;
    return ctx.org.groups.find((g) => g.primaryDomain === activeScope) ?? null;
  }, [ctx.org.groups, activeScope]);

  const scopeOptions = useMemo(
    () => ["Organization", ...ctx.org.groups.map((g) => g.primaryDomain)],
    [ctx.org.groups],
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Settings</PageHeaderTitle>
          </div>
        </PageHeaderRow>
      </PageHeader>

      {ctx.org.groups.length === 0 ? (
        <>
          <OrganizationSettingsFields key={ctx.org.id} ctx={ctx} />
          <Divider color="var(--foreground)" strength={0.3} decorative />
          <Empty className="border border-dashed border-border p-8">
            <EmptyHeader>
              <EmptyTitle>No domain settings yet</EmptyTitle>
              <EmptyDescription>
                Add a domain to configure storage quotas and mail account settings.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => ctx.openAddDomain({ mode: "separate" })}>
                <Glyph name="plus" data-icon="inline-start" />
                Add domain
              </Button>
            </EmptyContent>
          </Empty>
        </>
      ) : ctx.org.groups.length === 1 && activeGroup ? (
        /* Single domain: one plain page with no grouping */
        <>
          <OrganizationSettingsFields key={ctx.org.id} ctx={ctx} />
          <DomainGroupSettingsFields
            key={activeGroup.id}
            ctx={ctx}
            group={activeGroup}
            headingLevel={2}
            firstDivided
          />
        </>
      ) : useSearchablePicker ? (
        /* Many Primary Domains: searchable picker with Organization beside the domains */
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
            <div className="flex flex-wrap items-center gap-3">
              <Text variant="caption" render={<label htmlFor="settings-scope-picker" />}>
                Settings for
              </Text>
              <DomainCombobox
                id="settings-scope-picker"
                items={scopeOptions}
                value={activeScope === "organization" ? "Organization" : activeScope}
                onValueChange={(val) => {
                  if (val === "Organization") {
                    ctx.goSettings("organization");
                  } else if (val) {
                    ctx.goSettings(val);
                  }
                }}
                placeholder="Search organization or domain"
                emptyLabel="Nothing matches."
                ariaLabel="Settings scope"
                className="w-64"
              />
            </div>
            <Text variant="caption" numeric>
              Organization and {ctx.org.groups.length} primary domains
            </Text>
          </div>

          {activeScope === "organization" || !activeGroup ? (
            <OrganizationSettingsFields key={ctx.org.id} ctx={ctx} />
          ) : (
            <div className="flex flex-col gap-6">
              <DomainScopeBanner group={activeGroup} />
              <DomainGroupSettingsFields
                key={activeGroup.id}
                ctx={ctx}
                group={activeGroup}
                headingLevel={2}
                firstDivided={false}
              />
            </div>
          )}
        </div>
      ) : (
        /* Several Primary Domains: Organization sits as its own tab beside the domains */
        <Tabs
          value={activeScope}
          onValueChange={(val) => {
            if (typeof val === "string") ctx.goSettings(val);
          }}
          className="gap-6"
        >
          <div className="max-w-full overflow-x-auto">
            <TabsList>
              <TabsTrigger value="organization">Organization</TabsTrigger>
              {ctx.org.groups.map((g) => {
                const st = groupStatus(g);
                return (
                  <TabsTrigger key={g.id} value={g.primaryDomain}>
                    <StatusGlyph state={st.state} />
                    <span>{g.primaryDomain}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </div>

          <TabsContent value="organization">
            <OrganizationSettingsFields key={ctx.org.id} ctx={ctx} />
          </TabsContent>

          {ctx.org.groups.map((g) => (
            <TabsContent key={g.id} value={g.primaryDomain} className="flex flex-col gap-6">
              <DomainScopeBanner group={g} />
              <DomainGroupSettingsFields
                key={g.id}
                ctx={ctx}
                group={g}
                headingLevel={2}
                firstDivided={false}
              />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  );
}

function DomainScopeBanner({ group }: { group: DomainGroupData }) {
  const linkedNames = group.domains.filter((d) => !d.isPrimary).map((d) => d.name);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border border-border bg-muted/20 px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <Text size="xs" tone="foreground">
          Applies to {group.primaryDomain}
          {linkedNames.length > 0 ? ` and linked ${linkedNames.join(", ")}` : ""}
        </Text>
        <Text variant="caption" numeric>
          {group.usedGb.toFixed(1)} / {group.quotaGb} GB used · {group.accounts.length} mail{" "}
          {group.accounts.length === 1 ? "account" : "accounts"}
        </Text>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Console Shell (flat organization-wide sidebar + user menu at foot)
// ---------------------------------------------------------------------------

function SidebarNavItem({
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
      aria-current={active ? "page" : undefined}
      onClick={() => {
        onSelect();
        setOpenMobile(false);
      }}
    >
      {children}
    </SidebarMenuButton>
  );
}

function UserFooterMenu({ ctx }: { ctx: ConsoleCtx }) {
  const { setOpenMobile } = useSidebar();
  const isDeployment = ctx.screen.kind === "deployment-settings";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarMenuButton
            size="lg"
            isActive={isDeployment}
            className="border border-sidebar-border px-3"
          />
        }
      >
        <Text
          render={<span className="grid size-7 shrink-0 place-items-center border border-input" />}
          size="xs"
          tone="foreground"
        >
          A
        </Text>
        <span className="flex min-w-0 flex-1 flex-col text-left">
          <Text render={<span className="truncate" />} size="xs" tone="foreground">
            ada@northwind.io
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
        <DropdownMenuLabel>Deployment</DropdownMenuLabel>
        <DropdownMenuItem
          onClick={() => {
            ctx.goDeploymentSettings();
            setOpenMobile(false);
          }}
          className="flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2">
            <Glyph name="settings" />
            <span>Deployment settings</span>
          </span>
          {isDeployment && <Glyph name="check" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => {
            setOpenMobile(false);
            toast("Signed out (prototype).");
          }}
        >
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SharedPageShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>{title}</PageHeaderTitle>
            {description && <PageHeaderDescription>{description}</PageHeaderDescription>}
          </div>
        </PageHeaderRow>
      </PageHeader>
      {children}
    </div>
  );
}

function FlatConsoleShell({ ctx, dialogOpen }: { ctx: ConsoleCtx; dialogOpen: boolean }) {
  const activeGroupForDetail = useMemo(() => {
    if (ctx.screen.kind !== "domain-detail") return null;
    const { primaryDomain } = ctx.screen;
    return (
      ctx.org.groups.find((g) => g.primaryDomain === primaryDomain) ??
      ctx.org.groups.find((g) => g.domains.some((d) => d.name === primaryDomain)) ??
      null
    );
  }, [ctx.org.groups, ctx.screen]);

  const pageDomains: readonly PageDomain[] = useMemo(
    () =>
      ctx.org.groups.map((g) => ({
        primaryDomain: g.primaryDomain,
        linkedDomains: g.domains.filter((d) => !d.isPrimary).map((d) => d.name),
        accounts: g.accounts.map((a) => a.address),
      })),
    [ctx.org.groups],
  );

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
          <SidebarGroup className="py-1">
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

          <SidebarGroup className="py-1">
            <SidebarGroupLabel>Mail</SidebarGroupLabel>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarNavItem
                  active={ctx.screen.kind === "accounts"}
                  onSelect={ctx.goAccounts}
                >
                  <Text render={<span />}>Mail accounts</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarNavItem
                  active={
                    ctx.screen.kind === "domains" || ctx.screen.kind === "domain-detail"
                  }
                  onSelect={ctx.goDomains}
                >
                  <Text render={<span />}>Domains</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarNavItem
                  active={ctx.screen.kind === "sending"}
                  onSelect={ctx.goSending}
                >
                  <Text render={<span />}>Sending</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarNavItem
                  active={ctx.screen.kind === "metrics"}
                  onSelect={ctx.goMetrics}
                >
                  <Text render={<span />}>Metrics</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarNavItem active={ctx.screen.kind === "logs"} onSelect={ctx.goLogs}>
                  <Text render={<span />}>Logs</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>

          <SidebarGroup className="py-1">
            <SidebarGroupLabel>Organization</SidebarGroupLabel>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarNavItem
                  active={ctx.screen.kind === "api-keys"}
                  onSelect={ctx.goApiKeys}
                >
                  <Text render={<span />}>API keys</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarNavItem
                  active={ctx.screen.kind === "webhooks"}
                  onSelect={ctx.goWebhooks}
                >
                  <Text render={<span />}>Webhooks</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarNavItem active={ctx.screen.kind === "users"} onSelect={ctx.goUsers}>
                  <Text render={<span />}>Users</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarNavItem
                  active={ctx.screen.kind === "settings"}
                  onSelect={() => ctx.goSettings()}
                >
                  <Text render={<span />}>Settings</Text>
                </SidebarNavItem>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="p-4">
          <UserFooterMenu ctx={ctx} />
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0">
        <div className="flex h-12 items-center gap-3 border-b border-border px-4 md:hidden">
          <SidebarTrigger />
          <Text size="xs" tone="foreground" render={<span className="truncate" />}>
            {ctx.screen.kind === "deployment-settings" ? "Deployment settings" : ctx.org.name}
          </Text>
        </div>
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-6 pb-16 md:px-10 md:py-8">
          {ctx.screen.kind === "accounts" ? (
            <MailAccountsScreen key={ctx.org.id} ctx={ctx} />
          ) : ctx.screen.kind === "domains" ? (
            <DomainsScreen key={ctx.org.id} ctx={ctx} />
          ) : ctx.screen.kind === "domain-detail" && activeGroupForDetail ? (
            <PrimaryDomainDetailScreen
              key={activeGroupForDetail.id}
              ctx={ctx}
              group={activeGroupForDetail}
              dialogOpen={dialogOpen}
            />
          ) : ctx.screen.kind === "domain-detail" ? (
            <DomainsScreen key={ctx.org.id} ctx={ctx} />
          ) : ctx.screen.kind === "sending" ? (
            <SharedPageShell title="Sending">
              <SendingPage key={ctx.org.id} domains={pageDomains} />
            </SharedPageShell>
          ) : ctx.screen.kind === "metrics" ? (
            <SharedPageShell title="Metrics">
              <MetricsPage key={ctx.org.id} domains={pageDomains} />
            </SharedPageShell>
          ) : ctx.screen.kind === "logs" ? (
            <SharedPageShell title="Logs">
              <LogsPage key={ctx.org.id} domains={pageDomains} />
            </SharedPageShell>
          ) : ctx.screen.kind === "api-keys" ? (
            <SharedPageShell title="API keys">
              <ApiKeysPage
                key={ctx.org.id}
                organizationName={ctx.org.name}
                domains={pageDomains}
              />
            </SharedPageShell>
          ) : ctx.screen.kind === "webhooks" ? (
            <SharedPageShell title="Webhooks">
              <WebhooksPage
                key={ctx.org.id}
                organizationName={ctx.org.name}
                domains={pageDomains}
              />
            </SharedPageShell>
          ) : ctx.screen.kind === "users" ? (
            <SharedPageShell title="Users">
              <UsersPage
                key={ctx.org.id}
                organizationName={ctx.org.name}
                domains={pageDomains}
              />
            </SharedPageShell>
          ) : ctx.screen.kind === "deployment-settings" ? (
            <SharedPageShell
              title="Deployment settings"
              description="Install-wide configuration. Administrator only."
            >
              <DeploymentSettingsPage />
            </SharedPageShell>
          ) : (
            <SettingsScreen
              key={ctx.org.id}
              ctx={ctx}
              selectedScope={ctx.screen.scope}
            />
          )}
        </div>
      </SidebarInset>
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Root Prototype Component (state, dialogs, command palette)
// ---------------------------------------------------------------------------

export function NavFlatPrototype() {
  const { org: searchOrg, screen: searchScreen } = useSearch({ strict: false }) as PrototypeSearch;
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState<OrgData[]>(INITIAL_ORGS);
  const resolvedOrg = useMemo(() => {
    if (searchOrg) {
      const match = orgs.find((o) => o.slug === searchOrg || o.id === searchOrg);
      if (match) return match;
    }
    return orgs[0]!;
  }, [orgs, searchOrg]);

  const screen = useMemo(() => parseScreenParam(searchScreen), [searchScreen]);
  const [checkingDomain, setCheckingDomain] = useState<string | null>(null);
  const [expandedLinkedDomain, setExpandedLinkedDomain] = useState<string | null>(null);

  // Dialog state
  const [commandOpen, setCommandOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgDomain, setNewOrgDomain] = useState("");

  const [addDomainOpen, setAddDomainOpen] = useState(false);
  const [addDomainKind, setAddDomainKind] = useState<"separate" | "link">("separate");
  const [addDomainTargetGroupId, setAddDomainTargetGroupId] = useState<string>("");
  const [addDomainInput, setAddDomainInput] = useState("");

  const [createAcctOpen, setCreateAcctOpen] = useState(false);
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

  const [statsTarget, setStatsTarget] = useState<{ groupId: string; address: string } | null>(null);
  const [quotaTarget, setQuotaTarget] = useState<{ groupId: string; address: string } | null>(null);
  const [quotaInput, setQuotaInput] = useState("");

  const [resetPwTarget, setResetPwTarget] = useState<{ groupId: string; address: string } | null>(
    null,
  );
  const [resetWithLink, setResetWithLink] = useState(false);

  const [issueLinkTarget, setIssueLinkTarget] = useState<{
    groupId: string;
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
    | { kind: "account"; groupId: string; address: string }
    | { kind: "domain"; groupId: string; domainName: string }
    | { kind: "group"; groupId: string; primaryDomain: string }
  >(null);

  const allAdmittedDomains = useMemo(
    () =>
      resolvedOrg.groups.flatMap((g) =>
        g.domains.filter((d) => !d.pending).map((d) => ({ group: g, domain: d })),
      ),
    [resolvedOrg.groups],
  );

  const anyDialogOpen = Boolean(
    commandOpen ||
      createOrgOpen ||
      addDomainOpen ||
      createAcctOpen ||
      credentialsOnce ||
      statsTarget ||
      quotaTarget ||
      resetPwTarget ||
      issueLinkTarget ||
      issuedLinkResult ||
      deleteTarget,
  );

  const setScreenAndSync = (next: ParsedScreen) => {
    void navigate({
      to: ".",
      search: (prev: object) => ({ ...prev, screen: serializeScreen(next) }),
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
    setExpandedLinkedDomain(null);
    const nextScreen: ParsedScreen = { kind: "accounts" };
    void navigate({
      to: ".",
      search: (prev: object) => ({
        ...prev,
        org: target.slug,
        screen: serializeScreen(nextScreen),
      }),
      replace: true,
    });
  };

  const handleCheckDomainRecords = (targetGroupId: string, domainName: string) => {
    setCheckingDomain(domainName);
    setTimeout(() => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                groups: o.groups.map((grp) =>
                  grp.id !== targetGroupId
                    ? grp
                    : {
                        ...grp,
                        domains: grp.domains.map((dom) => {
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
      o.groups.some((grp) => grp.domains.some((d) => d.name === clean)),
    );
    if (alreadyExists) {
      toast.error(`${clean} is already in use.`);
      return;
    }

    const effectiveKind = resolvedOrg.groups.length === 0 ? "separate" : addDomainKind;
    const token = generateToken();
    const newDomainObj: DomainData = {
      name: clean,
      isPrimary: effectiveKind === "separate",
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

    if (effectiveKind === "separate") {
      const newGrpId = `grp-${Date.now()}`;
      const newGroup: DomainGroupData = {
        id: newGrpId,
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
        prev.map((o) => (o.id === resolvedOrg.id ? { ...o, groups: [...o.groups, newGroup] } : o)),
      );
      setAddDomainOpen(false);
      setAddDomainInput("");
      setExpandedLinkedDomain(null);
      setScreenAndSync({ kind: "domain-detail", primaryDomain: clean });
      toast.success(`Added ${clean}`);
    } else {
      const targetGrp =
        resolvedOrg.groups.find((g) => g.id === addDomainTargetGroupId) ?? resolvedOrg.groups[0];
      if (!targetGrp) return;
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                groups: o.groups.map((grp) =>
                  grp.id !== targetGrp.id
                    ? grp
                    : { ...grp, domains: [...grp.domains, newDomainObj] },
                ),
              },
        ),
      );
      setAddDomainOpen(false);
      setAddDomainInput("");
      // Linked domains have no page of their own: open the Primary Domain page with the new linked domain expanded
      setExpandedLinkedDomain(clean);
      setScreenAndSync({ kind: "domain-detail", primaryDomain: targetGrp.primaryDomain });
      toast.success(`Linked ${clean} to ${targetGrp.primaryDomain}`);
    }
  };

  const handleCreateAccountSubmit = () => {
    const local = newAcctLocal.trim().toLowerCase();
    const chosenEntry =
      allAdmittedDomains.find((entry) => entry.domain.name === newAcctDomain) ??
      allAdmittedDomains[0];
    if (!local || !chosenEntry) {
      toast.error("Enter a local part and choose a domain.");
      return;
    }
    const { group, domain } = chosenEntry;
    const address = `${local}@${domain.name}`;
    if (group.accounts.some((a) => a.address === address)) {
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
      domain: domain.name,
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
              groups: o.groups.map((item) =>
                item.id !== group.id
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
    setCreateAcctOpen(false);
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
                groups: o.groups.map((grp) =>
                  grp.id !== deleteTarget.groupId
                    ? grp
                    : {
                        ...grp,
                        accounts: grp.accounts.filter((a) => a.address !== deleteTarget.address),
                      },
                ),
              },
        ),
      );
      toast.success(`Deleted ${deleteTarget.address}`);
    } else if (deleteTarget.kind === "domain") {
      const targetGrp = resolvedOrg.groups.find((g) => g.id === deleteTarget.groupId);
      const deletingLastDomain = targetGrp && targetGrp.domains.length <= 1;
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                groups: deletingLastDomain
                  ? o.groups.filter((grp) => grp.id !== deleteTarget.groupId)
                  : o.groups.map((grp) =>
                      grp.id !== deleteTarget.groupId
                        ? grp
                        : {
                            ...grp,
                            domains: grp.domains.filter((d) => d.name !== deleteTarget.domainName),
                          },
                    ),
              },
        ),
      );
      if (deletingLastDomain) {
        setScreenAndSync({ kind: "domains" });
      } else if (expandedLinkedDomain === deleteTarget.domainName) {
        setExpandedLinkedDomain(null);
      }
      toast.success(`Deleted ${deleteTarget.domainName}`);
    } else if (deleteTarget.kind === "group") {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : { ...o, groups: o.groups.filter((grp) => grp.id !== deleteTarget.groupId) },
        ),
      );
      setScreenAndSync({ kind: "settings" });
      toast.success(`Deleted ${deleteTarget.primaryDomain}`);
    }
    setDeleteTarget(null);
  };

  const ctx: ConsoleCtx = {
    orgs,
    org: resolvedOrg,
    screen,
    checkingDomain,
    expandedLinkedDomain,
    setExpandedLinkedDomain,
    selectOrg,
    goAccounts: () => setScreenAndSync({ kind: "accounts" }),
    goDomains: () => setScreenAndSync({ kind: "domains" }),
    goPrimaryDomain: (primaryDomain, expandLinked = null) => {
      setExpandedLinkedDomain(expandLinked);
      setScreenAndSync({ kind: "domain-detail", primaryDomain });
    },
    goSending: () => setScreenAndSync({ kind: "sending" }),
    goMetrics: () => setScreenAndSync({ kind: "metrics" }),
    goLogs: () => setScreenAndSync({ kind: "logs" }),
    goApiKeys: () => setScreenAndSync({ kind: "api-keys" }),
    goWebhooks: () => setScreenAndSync({ kind: "webhooks" }),
    goUsers: () => setScreenAndSync({ kind: "users" }),
    goSettings: (scope) => setScreenAndSync({ kind: "settings", scope }),
    goDeploymentSettings: () => setScreenAndSync({ kind: "deployment-settings" }),
    openAddDomain: (opts) => {
      const mode =
        opts?.mode === "link" && resolvedOrg.groups.length > 0 ? "link" : "separate";
      setAddDomainKind(mode);
      setAddDomainTargetGroupId(opts?.targetGroupId ?? resolvedOrg.groups[0]?.id ?? "");
      setAddDomainInput("");
      setAddDomainOpen(true);
    },
    openCreateAccount: (preselectedDomain) => {
      const match = preselectedDomain
        ? allAdmittedDomains.find((entry) => entry.domain.name === preselectedDomain)
        : undefined;
      setNewAcctDomain(match?.domain.name ?? allAdmittedDomains[0]?.domain.name ?? "");
      setNewAcctLocal("");
      setNewAcctQuotaMb("");
      setNewAcctWithLink(false);
      setNewAcctEmail("");
      setCreateAcctOpen(true);
    },
    openAccountStats: (grpId, address) => setStatsTarget({ groupId: grpId, address }),
    openAccountQuota: (grpId, address) => {
      const grp = resolvedOrg.groups.find((g) => g.id === grpId);
      const acc = grp?.accounts.find((a) => a.address === address);
      setQuotaInput(acc?.quotaMb == null ? "" : String(acc.quotaMb));
      setQuotaTarget({ groupId: grpId, address });
    },
    openResetPassword: (grpId, address) => {
      setResetWithLink(false);
      setResetPwTarget({ groupId: grpId, address });
    },
    openIssueSetupLink: (grpId, address) => {
      setIssueLinkEmail("");
      setIssueLinkTarget({ groupId: grpId, address });
    },
    openDeleteAccount: (grpId, address) =>
      setDeleteTarget({ kind: "account", groupId: grpId, address }),
    openDeleteDomain: (grpId, domainName) =>
      setDeleteTarget({ kind: "domain", groupId: grpId, domainName }),
    openDeleteGroup: (grpId) => {
      const grp = resolvedOrg.groups.find((g) => g.id === grpId);
      if (grp) setDeleteTarget({ kind: "group", groupId: grpId, primaryDomain: grp.primaryDomain });
    },
    openCommandPalette: () => setCommandOpen(true),
    openCreateOrg: () => {
      setNewOrgName("");
      setNewOrgDomain("");
      setCreateOrgOpen(true);
    },
    checkDomainRecords: handleCheckDomainRecords,
    makePrimaryDomain: (grpId, domainName) => {
      const prevGrp = resolvedOrg.groups.find((g) => g.id === grpId);
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                groups: o.groups.map((grp) =>
                  grp.id !== grpId
                    ? grp
                    : {
                        ...grp,
                        primaryDomain: domainName,
                        domains: grp.domains.map((d) => ({
                          ...d,
                          isPrimary: d.name === domainName,
                        })),
                      },
                ),
              },
        ),
      );
      if (
        prevGrp &&
        screen.kind === "domain-detail" &&
        screen.primaryDomain === prevGrp.primaryDomain
      ) {
        setExpandedLinkedDomain(null);
        setScreenAndSync({ kind: "domain-detail", primaryDomain: domainName });
      }
      toast.success(`${domainName} is now the primary domain`);
    },
    updateOrgSettings: ({ name, slug }) => {
      setOrgs((prev) =>
        prev.map((o) => (o.id === resolvedOrg.id ? { ...o, name, slug } : o)),
      );
      if (slug !== resolvedOrg.slug) {
        void navigate({
          to: ".",
          search: (prev: object) => ({ ...prev, org: slug }),
          replace: true,
        });
      }
      toast.success("Organization settings saved");
    },
    updateGroupSettings: (grpId, patch) => {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : {
                ...o,
                groups: o.groups.map((grp) => (grp.id === grpId ? { ...grp, ...patch } : grp)),
              },
        ),
      );
      toast.success("Settings saved");
    },
  };

  const selectedCreateEntry = useMemo(
    () =>
      allAdmittedDomains.find((entry) => entry.domain.name === newAcctDomain) ??
      allAdmittedDomains[0] ??
      null,
    [allAdmittedDomains, newAcctDomain],
  );

  const statsGroup = statsTarget
    ? resolvedOrg.groups.find((g) => g.id === statsTarget.groupId) ?? null
    : null;
  const statsAccount = statsTarget
    ? statsGroup?.accounts.find((a) => a.address === statsTarget.address) ?? null
    : null;

  const quotaGroup = quotaTarget
    ? resolvedOrg.groups.find((g) => g.id === quotaTarget.groupId) ?? null
    : null;

  return (
    <>
      <Toaster theme="dark" />

      <FlatConsoleShell ctx={ctx} dialogOpen={anyDialogOpen} />

      {/* Command Palette (⌘K) */}
      <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
        <CommandInput placeholder="Search pages, domains or actions" />
        <CommandList>
          <CommandEmpty>Nothing matches.</CommandEmpty>
          <CommandGroup heading="Actions">
            {allAdmittedDomains.length > 0 && (
              <CommandItem
                onSelect={() => {
                  setCommandOpen(false);
                  ctx.openCreateAccount();
                }}
              >
                <Glyph name="plus" />
                Create mail account
              </CommandItem>
            )}
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.openAddDomain({ mode: "separate" });
              }}
            >
              <Glyph name="globe" />
              Add domain
            </CommandItem>
            {resolvedOrg.groups.length > 0 && (
              <CommandItem
                onSelect={() => {
                  setCommandOpen(false);
                  ctx.openAddDomain({ mode: "link", targetGroupId: resolvedOrg.groups[0]?.id });
                }}
              >
                <Glyph name="plus" />
                Link domain to existing domain
              </CommandItem>
            )}
          </CommandGroup>

          <CommandGroup heading={resolvedOrg.name}>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goAccounts();
              }}
            >
              <Glyph name="mail" />
              Mail accounts
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goDomains();
              }}
            >
              <Glyph name="globe" />
              Domains
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goSending();
              }}
            >
              <Glyph name="tray" />
              Sending
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goMetrics();
              }}
            >
              <Glyph name="grid" />
              Metrics
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goLogs();
              }}
            >
              <Glyph name="book-open" />
              Logs
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goApiKeys();
              }}
            >
              <Glyph name="copy" />
              API keys
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goWebhooks();
              }}
            >
              <Glyph name="refresh" />
              Webhooks
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goUsers();
              }}
            >
              <Glyph name="layout" />
              Users
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goSettings();
              }}
            >
              <Glyph name="settings" />
              Settings
            </CommandItem>
          </CommandGroup>

          <CommandGroup heading="Deployment">
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.goDeploymentSettings();
              }}
            >
              <Glyph name="settings" />
              Deployment settings
            </CommandItem>
          </CommandGroup>

          {resolvedOrg.groups.length > 0 && (
            <CommandGroup heading="Primary domains">
              {resolvedOrg.groups.map((grp) => {
                const extra = grp.domains.length - 1;
                return (
                  <Fragment key={grp.id}>
                    <CommandItem
                      onSelect={() => {
                        setCommandOpen(false);
                        ctx.goPrimaryDomain(grp.primaryDomain);
                      }}
                    >
                      <StatusGlyph state={groupStatus(grp).state} />
                      {grp.primaryDomain}
                      {extra > 0 ? ` (+${extra} linked)` : ""} · Records
                    </CommandItem>
                    {resolvedOrg.groups.length > 1 && (
                      <CommandItem
                        onSelect={() => {
                          setCommandOpen(false);
                          ctx.goSettings(grp.primaryDomain);
                        }}
                      >
                        <Glyph name="settings" />
                        {grp.primaryDomain} · Settings
                      </CommandItem>
                    )}
                  </Fragment>
                );
              })}
            </CommandGroup>
          )}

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
      <Dialog open={addDomainOpen} onOpenChange={setAddDomainOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {addDomainKind === "link" && resolvedOrg.groups.length > 0
                ? "Link domain"
                : "Add domain"}
            </DialogTitle>
            <DialogDescription>
              Starts as a pending domain until its ownership TXT record passes its record check.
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

            {resolvedOrg.groups.length > 0 && (
              <Field>
                <FieldLabel>How should this domain be set up?</FieldLabel>
                <RadioGroup
                  value={addDomainKind}
                  onValueChange={(v) => setAddDomainKind(v as "separate" | "link")}
                  aria-label="Domain setup mode"
                >
                  <label
                    htmlFor="domain-mode-separate"
                    className={cn(
                      "flex cursor-pointer items-start gap-3 border p-3 transition-colors",
                      addDomainKind === "separate"
                        ? "border-foreground bg-muted/30"
                        : "border-border hover:border-input",
                    )}
                  >
                    <RadioGroupItem id="domain-mode-separate" value="separate" className="mt-0.5" />
                    <span className="flex flex-col gap-0.5">
                      <Text size="xs" tone="foreground">
                        Separate domain
                      </Text>
                      <Text variant="caption">
                        Isolated mail accounts, storage quota and settings.
                      </Text>
                    </span>
                  </label>
                  <label
                    htmlFor="domain-mode-link"
                    className={cn(
                      "flex cursor-pointer items-start gap-3 border p-3 transition-colors",
                      addDomainKind === "link"
                        ? "border-foreground bg-muted/30"
                        : "border-border hover:border-input",
                    )}
                  >
                    <RadioGroupItem id="domain-mode-link" value="link" className="mt-0.5" />
                    <span className="flex flex-col gap-0.5">
                      <Text size="xs" tone="foreground">
                        Link to an existing domain
                      </Text>
                      <Text variant="caption">
                        Shares mail accounts, storage quota and settings with a primary domain.
                      </Text>
                    </span>
                  </label>
                </RadioGroup>
              </Field>
            )}

            {resolvedOrg.groups.length > 0 && addDomainKind === "link" && (
              <Field>
                <FieldLabel htmlFor="proto-link-target">Primary domain</FieldLabel>
                {resolvedOrg.groups.length === 1 ? (
                  <Text
                    render={<div className="border border-border bg-muted/30 px-3 py-2" />}
                    size="xs"
                    tone="foreground"
                  >
                    {resolvedOrg.groups[0]!.primaryDomain}
                  </Text>
                ) : resolvedOrg.groups.length > 5 ? (
                  <DomainCombobox
                    id="proto-link-target"
                    items={resolvedOrg.groups.map((g) => g.primaryDomain)}
                    value={
                      resolvedOrg.groups.find((g) => g.id === addDomainTargetGroupId)
                        ?.primaryDomain ?? null
                    }
                    onValueChange={(val) => {
                      const match = resolvedOrg.groups.find((g) => g.primaryDomain === val);
                      if (match) setAddDomainTargetGroupId(match.id);
                    }}
                    placeholder="Search primary domain"
                    ariaLabel="Primary domain to link to"
                    className="w-full"
                  />
                ) : (
                  <Select
                    value={addDomainTargetGroupId}
                    onValueChange={(v) => setAddDomainTargetGroupId(v ?? "")}
                  >
                    <SelectTrigger id="proto-link-target" aria-label="Primary domain to link to">
                      <SelectValue>
                        {resolvedOrg.groups.find((g) => g.id === addDomainTargetGroupId)
                          ?.primaryDomain ?? "Choose primary domain"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {resolvedOrg.groups.map((g) => (
                        <SelectItem key={g.id} value={g.id}>
                          {g.primaryDomain}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </Field>
            )}
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddDomainOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleAddDomainSubmit}>
              {addDomainKind === "link" && resolvedOrg.groups.length > 0
                ? "Link domain"
                : "Add domain"}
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
                const newGrpId = `grp-${Date.now()}`;
                const created: OrgData = {
                  id: newOrgId,
                  slug: orgSlug,
                  name,
                  ownerEmail: resolvedOrg.ownerEmail,
                  groups: [
                    {
                      id: newGrpId,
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
                const nextScreen: ParsedScreen = { kind: "domain-detail", primaryDomain: dom };
                void navigate({
                  to: ".",
                  search: (prev: object) => ({
                    ...prev,
                    org: orgSlug,
                    screen: serializeScreen(nextScreen),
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
      <Dialog open={createAcctOpen} onOpenChange={setCreateAcctOpen}>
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
                {allAdmittedDomains.length === 1 ? (
                  <Text
                    render={<span className="border border-border bg-muted/40 px-3 py-1.5" />}
                    size="xs"
                    tone="foreground"
                  >
                    {allAdmittedDomains[0]!.domain.name}
                  </Text>
                ) : allAdmittedDomains.length > 5 ? (
                  <DomainCombobox
                    items={allAdmittedDomains.map(({ domain }) => domain.name)}
                    value={newAcctDomain || null}
                    onValueChange={(v) => {
                      if (v) setNewAcctDomain(v);
                    }}
                    placeholder="Search domain"
                    ariaLabel="Domain"
                    className="w-52"
                  />
                ) : (
                  <Select value={newAcctDomain} onValueChange={(v) => setNewAcctDomain(v ?? "")}>
                    <SelectTrigger className="w-48" aria-label="Domain">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {allAdmittedDomains.map(({ domain }) => (
                        <SelectItem key={domain.name} value={domain.name}>
                          {domain.name}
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
                placeholder={`${selectedCreateEntry?.group.defaultAccountQuotaMb ?? 2048} (default)`}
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
            <Button variant="outline" onClick={() => setCreateAcctOpen(false)}>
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
          {statsAccount && statsGroup && (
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
                description={`of ${formatMb(statsAccount.quotaMb ?? statsGroup.defaultAccountQuotaMb)}`}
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
              placeholder={`${quotaGroup?.defaultAccountQuotaMb ?? 2048} (default)`}
            />
            <FieldDescription>
              Leave blank to use the default ({formatMb(quotaGroup?.defaultAccountQuotaMb ?? 2048)}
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
                          groups: o.groups.map((grp) =>
                            grp.id !== quotaTarget.groupId
                              ? grp
                              : {
                                  ...grp,
                                  accounts: grp.accounts.map((a) =>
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
                          groups: o.groups.map((grp) =>
                            grp.id !== issueLinkTarget.groupId
                              ? grp
                              : {
                                  ...grp,
                                  accounts: grp.accounts.map((a) =>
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
