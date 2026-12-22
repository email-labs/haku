// PROTOTYPE (#273): one flat list of pages under a domain selector; the Organization lives in the User picker. Throwaway; never merge to main.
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
import { Kbd } from "@haku/ui/components/kbd";
import { LedgerActions, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { Logo } from "@haku/ui/components/logo";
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
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from "@haku/ui/components/sidebar";
import { Toaster } from "@haku/ui/components/sonner";
import { Sparkline } from "@haku/ui/components/sparkline";
import { StatusGlyph, type StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import { Step, Steps } from "@haku/ui/components/steps";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { PageKey } from "./ascii-icons";
import { ChoiceCards } from "./choice-cards";
import { FlushLedger, NARROW_ONLY, WIDE_ONLY } from "./flush-ledger";
import {
  Add,
  BareMetalServer,
  ChartColumn,
  DataBase,
  Earth,
  Link,
  Logout,
  Password,
  TrashCan,
  type CarbonIconType,
} from "./icons";
import { PageMark, SmallIcon } from "./page-marks";
import { PageHeading, Scope } from "./page-heading";
import { ApiKeysPage } from "./pages/api-keys";
import { DeploymentSettingsPage } from "./pages/deployment-settings";
import { LogsPage } from "./pages/logs";
import { MetricsPage } from "./pages/metrics";
import {
  formatQuota,
  formatStored,
  formatUsage,
  parseGigabytes,
  toGigabytes,
} from "./pages/mock-utils";
import { SendingPage } from "./pages/sending";
import type { PageDomain, SendingDomain } from "./pages/types";
import { Picker, PickerChevrons, PickerRow, type PickerOption } from "./picker";
import { SearchButton } from "./search-button";
import { SettingsScreen } from "./settings";
import { GigabytesField, Section, SettingsCard, SettingsRow } from "./settings-layout";

// ---------------------------------------------------------------------------
// Route & search params
// ---------------------------------------------------------------------------

interface PrototypeSearch {
  org?: string | undefined;
  /** Chosen Primary Domain; absent means all of them. */
  domain?: string | undefined;
  screen?: string | undefined;
}

/** The sidebar, from top to bottom. Deployment settings is reached from the User picker. */
const PAGES: readonly { key: PageKey; title: string }[] = [
  { key: "accounts", title: "Mail accounts" },
  { key: "domains", title: "Domains" },
  { key: "sending", title: "Sending" },
  { key: "metrics", title: "Metrics" },
  { key: "logs", title: "Logs" },
  { key: "api-keys", title: "API keys" },
  { key: "settings", title: "Settings" },
];

interface ParsedScreen {
  kind: PageKey;
  /** Settings only: show the Organization's while a domain stays chosen. */
  organization?: boolean;
}

function parseScreenParam(raw: string | undefined): ParsedScreen {
  if (raw === "settings:organization") return { kind: "settings", organization: true };
  if (raw === "deployment-settings") return { kind: "deployment-settings" };
  return { kind: PAGES.find((page) => page.key === raw)?.key ?? "accounts" };
}

function serializeScreen(screen: ParsedScreen): string {
  return screen.organization ? "settings:organization" : screen.kind;
}

/** Whose things a page shows: the chosen domain's, the Organization's or the whole deployment's. */
function screenScope(
  screen: ParsedScreen,
  chosen: DomainGroupData | null,
): "domain" | "organization" | "deployment" {
  switch (screen.kind) {
    case "api-keys":
      return "organization";
    case "settings":
      return chosen && !screen.organization ? "domain" : "organization";
    case "deployment-settings":
      return "deployment";
    case "accounts":
    case "domains":
    case "sending":
    case "metrics":
    case "logs":
      return "domain";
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
export interface DomainGroupData {
  id: string;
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
  name: string;
  ownerEmail: string;
  groups: DomainGroupData[];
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

function makeHarborGroup(spec: {
  primaryDomain: string;
  linked?: readonly string[];
  pending?: boolean;
  mxWarning?: boolean;
  quotaGb: number;
  usedGb: number;
  accounts: readonly { local: string; domain?: string; usedMb: number; lastSignIn: string }[];
}): DomainGroupData {
  const tokenBase = spec.primaryDomain
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 8)
    .padEnd(8, "0");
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
    id: `grp-hb-${spec.primaryDomain}`,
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
    primaryDomain: "alder.studio",
    quotaGb: 10,
    usedGb: 1.4,
    accounts: [
      { local: "hello", usedMb: 620, lastSignIn: "28m ago" },
      { local: "billing", usedMb: 290, lastSignIn: "2d ago" },
    ],
  }),
  makeHarborGroup({
    primaryDomain: "brine.co",
    quotaGb: 10,
    usedGb: 1.1,
    accounts: [
      { local: "team", usedMb: 540, lastSignIn: "2h ago" },
      { local: "press", usedMb: 180, lastSignIn: "5d ago" },
    ],
  }),
  makeHarborGroup({
    primaryDomain: "cairn.design",
    quotaGb: 10,
    usedGb: 0.7,
    accounts: [{ local: "info", usedMb: 430, lastSignIn: "1d ago" }],
  }),
  makeHarborGroup({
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
    primaryDomain: "estuary.io",
    quotaGb: 10,
    usedGb: 1.8,
    accounts: [
      { local: "ops", usedMb: 860, lastSignIn: "42m ago" },
      { local: "support", usedMb: 490, lastSignIn: "3h ago" },
    ],
  }),
  makeHarborGroup({
    primaryDomain: "fjord.works",
    quotaGb: 10,
    usedGb: 0.5,
    accounts: [{ local: "hello", usedMb: 310, lastSignIn: "1d ago" }],
  }),
  makeHarborGroup({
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
    primaryDomain: "kelp.supply",
    quotaGb: 10,
    usedGb: 0.9,
    accounts: [{ local: "orders", usedMb: 590, lastSignIn: "2h ago" }],
  }),
  makeHarborGroup({
    primaryDomain: "lantern.fm",
    quotaGb: 10,
    usedGb: 0.8,
    accounts: [{ local: "host", usedMb: 480, lastSignIn: "8h ago" }],
  }),
  makeHarborGroup({
    primaryDomain: "mooring.dev",
    quotaGb: 10,
    usedGb: 1.5,
    accounts: [
      { local: "ci", usedMb: 670, lastSignIn: "15m ago" },
      { local: "security", usedMb: 340, lastSignIn: "1d ago" },
    ],
  }),
  makeHarborGroup({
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
    name: "Northwind Labs",
    ownerEmail: "ada@northwind.io",
    groups: [
      {
        id: "grp-nw-main",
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
    name: "Acme Corp",
    ownerEmail: "founder@acme.com",
    groups: [
      {
        id: "grp-acme-main",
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
    name: "Solstice Inc",
    ownerEmail: "ops@solstice.example",
    groups: [],
  },
  {
    id: "org-harbor",
    name: "Harbor Agency",
    ownerEmail: "marta@harbor.agency",
    groups: HARBOR_GROUPS,
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

/** What is wrong with a domain, or null when nothing needs doing. */
function groupAttention(group: DomainGroupData) {
  const status = groupStatus(group);
  return status.state === "success" ? null : status;
}

/** Sending needs ownership and DKIM; where a domain receives its mail does not matter. */
function sendingDomain(domain: DomainData): SendingDomain {
  const dkim = domain.records.find((r) => r.kind === "dkim");
  return {
    name: domain.name,
    selector: dkim ? dkim.name.slice(0, dkim.name.indexOf(".")) : null,
    state: domain.pending
      ? "pending"
      : dkim?.result === "passes"
        ? "ready"
        : dkim?.result === "unknown"
          ? "unknown"
          : "missing",
  };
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

function StatCard({
  label,
  value,
  description,
  trend,
  trendLabel,
}: {
  label: string;
  value: React.ReactNode;
  description?: string;
  trend?: readonly number[];
  trendLabel?: string;
}) {
  return (
    <Card className="gap-2 px-4 py-4">
      <Text variant="caption">{label}</Text>
      <Text variant="stat">{value}</Text>
      {trend && trendLabel && (
        <Sparkline data={trend} label={trendLabel} color="var(--foreground)" height={28} />
      )}
      {description && (
        <Text variant="caption" tone="muted">
          {description}
        </Text>
      )}
    </Card>
  );
}

function RecordCards({ records, isChecking }: { records: DnsRecordData[]; isChecking: boolean }) {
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

function DomainCombobox({
  id,
  items,
  value,
  onValueChange,
  placeholder,
  ariaLabel,
  className,
}: {
  id?: string | undefined;
  items: readonly string[];
  value: string | null;
  onValueChange: (next: string | null) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string | undefined;
}) {
  return (
    <Combobox items={items} value={value} onValueChange={onValueChange} autoHighlight>
      <ComboboxInput
        id={id}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={className}
      />
      <ComboboxContent>
        <ComboboxEmpty>No domain matches.</ComboboxEmpty>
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

/** What the storage quota field of a Mail Account holds while "Unlimited" is ticked. */
const UNLIMITED = "unlimited";

const quotaText = (quotaMb: number | null) =>
  quotaMb === null ? "" : quotaMb === Infinity ? UNLIMITED : toGigabytes(quotaMb);

/** The typed quota in MB, null for the default, or undefined when it is not a size. */
function parseAccountQuota(text: string): number | null | undefined {
  if (text === UNLIMITED) return Infinity;
  return text.trim() ? (parseGigabytes(text) ?? undefined) : null;
}

const quotaNote = (mb: number) => (mb === Infinity ? "Unlimited" : `of ${formatQuota(mb)}`);

/** A Mail Account's Storage Quota: a size, no limit, or blank for the default. */
function AccountQuotaField({
  id,
  label,
  value,
  onChange,
  defaultMb,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  defaultMb: number;
}) {
  const unlimited = value === UNLIMITED;
  return (
    <>
      <Field>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <GigabytesField
          id={id}
          value={unlimited ? "" : value}
          disabled={unlimited}
          onChange={(e) => onChange(e.target.value)}
          placeholder={unlimited ? "Unlimited" : `${formatQuota(defaultMb)} (default)`}
        />
      </Field>
      <Field orientation="horizontal">
        <Checkbox
          id={`${id}-unlimited`}
          checked={unlimited}
          onCheckedChange={(c) => onChange(c === true ? UNLIMITED : "")}
        />
        <FieldLabel htmlFor={`${id}-unlimited`}>Unlimited</FieldLabel>
      </Field>
    </>
  );
}

/** The choice to create a setup link along with a password, and where to email it. */
function SetupLinkFields({
  id,
  checked,
  onCheckedChange,
  email,
  onEmailChange,
}: {
  id: string;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  email: string;
  onEmailChange: (next: string) => void;
}) {
  return (
    <>
      <Field orientation="horizontal">
        <Checkbox id={id} checked={checked} onCheckedChange={(c) => onCheckedChange(c === true)} />
        <FieldLabel htmlFor={id}>Also create a setup link</FieldLabel>
      </Field>
      {checked && (
        <Field>
          <FieldLabel htmlFor={`${id}-email`}>Email setup link to (optional)</FieldLabel>
          <Input
            id={`${id}-email`}
            type="email"
            value={email}
            onChange={(e) => onEmailChange(e.target.value)}
            placeholder="person@example.com"
          />
          <FieldDescription>Sent once and not stored.</FieldDescription>
        </Field>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Console Controller Types
// ---------------------------------------------------------------------------

export interface ConsoleCtx {
  orgs: OrgData[];
  org: OrgData;
  screen: ParsedScreen;
  checkingDomain: string | null;
  expandedLinkedDomain: string | null;
  setExpandedLinkedDomain: (domainName: string | null) => void;
  /** The chosen Primary Domain with what shares its storage, or null for all of them. */
  chosen: DomainGroupData | null;
  /** What the choice leaves in view. */
  groups: DomainGroupData[];
  selectDomain: (primaryDomain: string | null) => void;
  selectOrg: (orgId: string) => void;
  goPage: (page: PageKey) => void;
  /** Opens a Primary Domain's page, with one of its linked domains' records open if named. */
  goDomain: (primaryDomain: string, linkedDomain?: string) => void;
  goSettings: (opts: { organization: boolean }) => void;
  goDomainSettings: (primaryDomain: string) => void;
  openAddDomain: (opts?: {
    mode?: "separate" | "link" | undefined;
    targetGroupId?: string | undefined;
  }) => void;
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
  updateOrgSettings: (patch: { name: string }) => void;
  updateGroupSettings: (
    groupId: string,
    patch: Partial<Pick<DomainGroupData, "quotaGb" | "defaultAccountQuotaMb" | "allowSelfDelete">>,
  ) => void;
}

// ---------------------------------------------------------------------------
// Screen 1: Mail Accounts (organization-wide)
// ---------------------------------------------------------------------------

/** The line under a scoped page's title: the chosen domain, or all of them. */
function DomainScope({ ctx }: { ctx: ConsoleCtx }) {
  if (ctx.org.groups.length === 0) return null;
  return <Scope>{ctx.chosen?.primaryDomain ?? "All domains"}</Scope>;
}

/** One line of an action menu: a small icon, then what it does. */
function ActionItem({
  icon,
  destructive = false,
  onClick,
  children,
}: {
  icon: CarbonIconType;
  destructive?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <DropdownMenuItem
      variant={destructive ? "destructive" : "default"}
      onClick={onClick}
      className="px-3 whitespace-nowrap"
    >
      <SmallIcon icon={icon} />
      {children}
    </DropdownMenuItem>
  );
}

function MailAccountsScreen({ ctx }: { ctx: ConsoleCtx }) {
  const [query, setQuery] = useState("");
  const { chosen, groups } = ctx;

  const admittedDomains = useMemo(
    () => groups.flatMap((g) => g.domains.filter((d) => !d.pending)),
    [groups],
  );
  const allAccounts = useMemo(
    () =>
      groups
        .flatMap((group) => group.accounts.map((account) => ({ group, account })))
        .sort((a, b) => a.account.address.localeCompare(b.account.address)),
    [groups],
  );
  const q = query.trim().toLowerCase();
  const filtered = allAccounts.filter(({ account }) => account.address.toLowerCase().includes(q));

  return (
    <div className="flex flex-col gap-8">
      <PageHeading
        page="accounts"
        title="Mail accounts"
        scope={<DomainScope ctx={ctx} />}
        actions={
          allAccounts.length > 0 && (
            <Button onClick={() => ctx.openCreateAccount(chosen?.primaryDomain)}>
              <Glyph name="plus" data-icon="inline-start" />
              Create mail account
            </Button>
          )
        }
      />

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
              {chosen ? `Verify ${chosen.primaryDomain} first` : "Verify a domain first"}
            </EmptyTitle>
            <EmptyDescription>
              Publish the ownership TXT record before creating mail accounts.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.goPage("domains")}>View required records</Button>
          </EmptyContent>
        </Empty>
      ) : allAccounts.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt variant="mail" />
          <EmptyHeader>
            <EmptyTitle>No mail accounts yet</EmptyTitle>
            <EmptyDescription>
              {admittedDomains.length === 1
                ? `Create a mail account to send and receive mail at ${admittedDomains[0]!.name}.`
                : "Create a mail account to send and receive mail."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => ctx.openCreateAccount(chosen?.primaryDomain)}>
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
            {q !== "" && (
              <Text variant="caption" numeric>
                {filtered.length} of {allAccounts.length}
              </Text>
            )}
          </div>

          {filtered.length === 0 ? (
            <Empty className="border border-dashed border-border p-8">
              <EmptyHeader>
                <EmptyTitle>No mail accounts match</EmptyTitle>
                <EmptyDescription>No mail account matches "{query.trim()}".</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setQuery("")}>
                  Clear filter
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <FlushLedger columns="1fr 10rem 7rem 3rem" narrowColumns="1fr 3rem">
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
                      <div className="flex items-center gap-2 @max-2xl:flex-wrap">
                        <Text render={<span className="truncate" />} tone="foreground">
                          {account.address}
                        </Text>
                        {account.setupLinkExpiresAt && <Badge variant="outline">Setup link</Badge>}
                      </div>
                      <Text variant="caption" numeric render={<div />} className={NARROW_ONLY}>
                        {formatUsage(account.usedMb, effectiveQuota)}
                      </Text>
                      <Text
                        variant="caption"
                        tone={account.lastSignIn === "never" ? "warning" : "muted"}
                        render={<div />}
                        className={NARROW_ONLY}
                      >
                        {account.lastSignIn === "never"
                          ? "Never signed in"
                          : `Last sign-in ${account.lastSignIn}`}
                      </Text>
                    </LedgerCell>
                    <LedgerCell className={WIDE_ONLY}>
                      <div className="flex flex-col gap-1">
                        <Text variant="caption" numeric>
                          {formatUsage(account.usedMb, effectiveQuota)}
                        </Text>
                        {effectiveQuota !== Infinity && (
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
                        )}
                      </div>
                    </LedgerCell>
                    <Text
                      render={<LedgerCell className={WIDE_ONLY} />}
                      size="sm"
                      tone={account.lastSignIn === "never" ? "warning" : "muted"}
                    >
                      {account.lastSignIn}
                    </Text>
                    <LedgerActions className="@max-2xl:opacity-100">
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
                        <DropdownMenuContent align="end" className="w-auto">
                          <ActionItem
                            icon={ChartColumn}
                            onClick={() => ctx.openAccountStats(group.id, account.address)}
                          >
                            Statistics
                          </ActionItem>
                          <ActionItem
                            icon={DataBase}
                            onClick={() => ctx.openAccountQuota(group.id, account.address)}
                          >
                            Change storage quota
                          </ActionItem>
                          <ActionItem
                            icon={Link}
                            onClick={() => ctx.openIssueSetupLink(group.id, account.address)}
                          >
                            Create setup link
                          </ActionItem>
                          <ActionItem
                            icon={Password}
                            onClick={() => ctx.openResetPassword(group.id, account.address)}
                          >
                            Reset password
                          </ActionItem>
                          <DropdownMenuSeparator />
                          <ActionItem
                            destructive
                            icon={TrashCan}
                            onClick={() => ctx.openDeleteAccount(group.id, account.address)}
                          >
                            Delete mail account
                          </ActionItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </LedgerActions>
                  </LedgerRow>
                );
              })}
            </FlushLedger>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Screen 2: Domains (Primary Domains with nested linked secondary domains)
// ---------------------------------------------------------------------------

/** How far a linked domain's setup is, and the records it needs. */
function LinkedDomainChecks({ domain, isChecking }: { domain: DomainData; isChecking: boolean }) {
  return (
    <>
      {isChecking && (
        <ProgressBar
          label={`Running record checks for ${domain.name}`}
          value={null}
          color="var(--foreground)"
        />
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
    </>
  );
}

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
          Remove its {accountsOnDomain} mail {accountsOnDomain === 1 ? "account" : "accounts"}{" "}
          before deleting {domain.name}.
        </Text>
      )}

      <LinkedDomainChecks domain={domain} isChecking={isChecking} />
    </div>
  );
}

/** What a domain's row says under its name when there is no room for the columns. */
function NarrowDomainFacts({
  domain,
  accounts,
  passing,
}: {
  domain: DomainData;
  accounts: number;
  passing: number;
}) {
  const status = domainStatus(domain);
  return (
    <div className={cn("flex flex-col gap-0.5 pt-1", NARROW_ONLY)}>
      <StatusMark state={status.state}>{status.label}</StatusMark>
      <Text variant="caption" numeric>
        {accounts} {accounts === 1 ? "mail account" : "mail accounts"} · {passing} of{" "}
        {domain.records.length} records
      </Text>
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
      <PageHeading
        page="domains"
        title="Domains"
        scope={<DomainScope ctx={ctx} />}
        actions={
          ctx.org.groups.length > 0 && (
            <>
              <Button variant="outline" onClick={() => ctx.openAddDomain({ mode: "link" })}>
                Link domain
              </Button>
              <Button onClick={() => ctx.openAddDomain({ mode: "separate" })}>
                <Glyph name="plus" data-icon="inline-start" />
                Add domain
              </Button>
            </>
          )
        }
      />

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
                <EmptyDescription>No domain matches "{query.trim()}".</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setQuery("")}>
                  Clear filter
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <FlushLedger columns="1fr 9rem 6rem 6rem 1rem" narrowColumns="1fr 1rem">
              <LedgerHeader>
                <Text render={<span />} size="xs" tone="muted">
                  Domain
                </Text>
                <Text render={<span />} size="xs" tone="muted">
                  Status
                </Text>
                <Text render={<span />} size="xs" tone="muted">
                  Mail accounts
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
                      onClick={() => ctx.goDomain(primary.name)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          ctx.goDomain(primary.name);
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
                        </div>
                        <NarrowDomainFacts
                          domain={primary}
                          accounts={primaryAccountCount}
                          passing={primaryPassing}
                        />
                      </LedgerCell>
                      <LedgerCell className={WIDE_ONLY}>
                        <StatusMark state={primaryStatus.state}>{primaryStatus.label}</StatusMark>
                      </LedgerCell>
                      <Text
                        render={<LedgerCell className={WIDE_ONLY} />}
                        size="sm"
                        tone="muted"
                        numeric
                      >
                        {primaryAccountCount}
                      </Text>
                      <Text
                        render={<LedgerCell className={WIDE_ONLY} />}
                        size="sm"
                        tone="muted"
                        numeric
                      >
                        {primaryPassing} of {primary.records.length}
                      </Text>
                      <Text
                        render={<span className="inline-flex justify-end" />}
                        size="sm"
                        tone="muted"
                      >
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
                                <Text
                                  render={<span className="truncate" />}
                                  size="sm"
                                  tone="foreground"
                                >
                                  {dom.name}
                                </Text>
                                <Text variant="caption" render={<span className="shrink-0" />}>
                                  Linked
                                </Text>
                              </div>
                              <div className="pl-10">
                                <NarrowDomainFacts
                                  domain={dom}
                                  accounts={count}
                                  passing={passing}
                                />
                              </div>
                            </LedgerCell>
                            <LedgerCell className={WIDE_ONLY}>
                              <StatusMark state={st.state}>{st.label}</StatusMark>
                            </LedgerCell>
                            <Text
                              render={<LedgerCell className={WIDE_ONLY} />}
                              size="sm"
                              tone="muted"
                              numeric
                            >
                              {count}
                            </Text>
                            <Text
                              render={<LedgerCell className={WIDE_ONLY} />}
                              size="sm"
                              tone="muted"
                              numeric
                            >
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
            </FlushLedger>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Screen 2b: Primary Domain Detail Page (holds Primary + its Linked Domains)
// ---------------------------------------------------------------------------

function PrimaryDomainDetailScreen({ ctx, group }: { ctx: ConsoleCtx; group: DomainGroupData }) {
  const primary = group.domains.find((d) => d.isPrimary) ?? group.domains[0];
  const linked = group.domains.filter((d) => !d.isPrimary);

  if (!primary) return null;

  const isCheckingPrimary = ctx.checkingDomain === primary.name;
  const accountsOnPrimary = group.accounts.filter((a) => a.domain === primary.name).length;
  const hasLinkedDomains = linked.length > 0;
  // Deleting the only domain deletes everything it holds, so that has the stricter confirmation.
  const deleteBlockReason = !hasLinkedDomains
    ? null
    : accountsOnPrimary > 0
      ? `Remove its ${accountsOnPrimary} mail ${accountsOnPrimary === 1 ? "account" : "accounts"} first.`
      : "Make a linked domain primary first.";

  return (
    <div className="flex flex-col gap-8">
      <PageHeading
        page="domains"
        title={
          <>
            {primary.name}
            {primary.pending && <StatusMark state="warning">Pending</StatusMark>}
          </>
        }
        scope={
          ctx.org.groups.length > 1 && (
            <Text variant="caption" render={<p />} className="flex items-center gap-2">
              <Glyph name="caret-left" />
              <Button variant="link" onClick={() => ctx.selectDomain(null)}>
                All domains
              </Button>
            </Text>
          )
        }
        actions={
          <Button
            variant="outline"
            disabled={isCheckingPrimary}
            onClick={() => ctx.checkDomainRecords(group.id, primary.name)}
          >
            <Glyph name="refresh" data-icon="inline-start" />
            {isCheckingPrimary ? "Checking…" : "Check now"}
          </Button>
        }
      />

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
                      <CollapsibleTrigger className="flex w-full min-w-0 items-center gap-3 text-left sm:w-auto sm:flex-1 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring">
                        <Text render={<span className="truncate" />} size="sm" tone="foreground">
                          {dom.name}
                        </Text>
                        <StatusMark state={st.state} className="shrink-0 whitespace-nowrap">
                          {st.label}
                        </StatusMark>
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
                        <LinkedDomainChecks domain={dom} isChecking={isCheckingDom} />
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

      <Section title="Danger zone">
        <SettingsCard destructive>
          <SettingsRow
            labelled={false}
            label={`Delete ${primary.name}`}
            help={
              deleteBlockReason ?? "Deletes this domain, its mail accounts and all stored mail."
            }
          >
            <Button
              variant="destructive"
              disabled={deleteBlockReason !== null}
              onClick={() => ctx.openDeleteGroup(group.id)}
            >
              Delete
            </Button>
          </SettingsRow>
        </SettingsCard>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Console Shell (flat organization-wide sidebar + user menu at foot)
// ---------------------------------------------------------------------------

const ALL = "";

/** What the sidebar's pages are narrowed to: all domains, or one Primary Domain. */
function DomainSelector({ ctx, className }: { ctx: ConsoleCtx; className?: string }) {
  const { setOpenMobile } = useSidebar();
  const { chosen, org, screen } = ctx;

  if (org.groups.length === 0) {
    return (
      <SidebarMenuButton
        size="lg"
        className={cn("pr-4 pl-6", className)}
        onClick={() => {
          setOpenMobile(false);
          ctx.openAddDomain({ mode: "separate" });
        }}
      >
        <PickerRow
          trailing={
            <Text render={<span />} size="sm" tone="muted">
              <Glyph name="plus" />
            </Text>
          }
        >
          Add a domain
        </PickerRow>
      </SidebarMenuButton>
    );
  }

  const options: PickerOption[] = org.groups.map((group) => {
    const attention = groupAttention(group);
    return {
      value: group.primaryDomain,
      label: group.primaryDomain,
      aliases: group.domains.filter((d) => !d.isPrimary).map((d) => d.name),
      note: attention && (
        <span title={attention.label} className="inline-flex shrink-0">
          <StatusGlyph state={attention.state} />
          <span className="sr-only">{attention.label}</span>
        </span>
      ),
    };
  });
  if (org.groups.length > 1) {
    options.unshift({
      value: ALL,
      label: "All domains",
      note: (
        <Text variant="caption" numeric>
          {org.groups.length}
        </Text>
      ),
    });
  }

  const inView = ctx.groups.filter((group) => groupAttention(group));
  const attention = inView[0] && groupAttention(inView[0]);
  const scope = screenScope(screen, chosen);

  return (
    <Picker
      label="Domains"
      searchLabel="Find domain"
      noMatch="No domain matches."
      options={options}
      value={chosen?.primaryDomain ?? ALL}
      onSelect={(value) => ctx.selectDomain(value === ALL ? null : value)}
      onDone={() => setOpenMobile(false)}
      actions={[
        { label: "Add domain", icon: Add, run: () => ctx.openAddDomain({ mode: "separate" }) },
      ]}
      hint={
        scope === "deployment"
          ? "Deployment settings are the same for every domain."
          : scope === "organization" && screen.kind !== "settings"
            ? `${PAGES.find((page) => page.key === screen.kind)?.title} belong to ${org.name}, whichever domain you choose.`
            : undefined
      }
      triggerClass={className}
      trigger={
        <PickerRow
          quiet={scope !== "domain"}
          trailing={
            <>
              {attention && (
                <>
                  <StatusGlyph state={chosen ? attention.state : "warning"} />
                  <span className="sr-only">
                    {chosen
                      ? attention.label
                      : `${inView.length} ${inView.length === 1 ? "needs" : "need"} attention`}
                  </span>
                </>
              )}
              <PickerChevrons />
            </>
          }
        >
          <span className="sr-only">Domain: </span>
          <span className="truncate">{chosen?.primaryDomain ?? "All domains"}</span>
        </PickerRow>
      }
    />
  );
}

/** The signed-in User and the Organization they are in, with everything that changes either. */
function UserPicker({ ctx }: { ctx: ConsoleCtx }) {
  const { setOpenMobile } = useSidebar();
  return (
    <Picker
      label="Organizations"
      searchLabel="Find organization"
      noMatch="No organization matches."
      side="top"
      options={ctx.orgs.map((org) => ({
        value: org.id,
        label: org.name,
        // The Administrator owns every Organization, so each one's User tells them apart.
        detail: org.ownerEmail,
      }))}
      value={ctx.org.id}
      onSelect={(id) => {
        if (id !== ctx.org.id) ctx.selectOrg(id);
      }}
      onDone={() => setOpenMobile(false)}
      actions={[
        { label: "Create organization", icon: Add, run: ctx.openCreateOrg },
        {
          label: "Deployment settings",
          icon: BareMetalServer,
          current: ctx.screen.kind === "deployment-settings",
          run: () => ctx.goPage("deployment-settings"),
        },
        { label: "Sign out", icon: Logout, run: () => toast("Signed out (prototype).") },
      ]}
      trigger={
        <PickerRow trailing={<PickerChevrons />}>
          <span className="sr-only">Organization: </span>
          <span className="truncate">{ctx.org.name}</span>
          <Text variant="caption" render={<span className="truncate" />}>
            ada@northwind.io
          </Text>
        </PickerRow>
      }
    />
  );
}

function PageLink({ ctx, page, title }: { ctx: ConsoleCtx; page: PageKey; title: string }) {
  const { setOpenMobile } = useSidebar();
  const active = ctx.screen.kind === page;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        className="h-9 pl-6"
        onClick={() => {
          ctx.goPage(page);
          setOpenMobile(false);
        }}
      >
        <PageMark page={page} />
        <span>{title}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function ScopedPage({
  ctx,
  page,
  title,
  children,
}: {
  ctx: ConsoleCtx;
  page: PageKey;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-8">
      <PageHeading page={page} title={title} scope={<DomainScope ctx={ctx} />} />
      {children}
    </div>
  );
}

function CurrentPage({ ctx }: { ctx: ConsoleCtx }) {
  const { chosen, org } = ctx;
  const toPageDomains = (groups: DomainGroupData[]): PageDomain[] =>
    groups.map((g) => ({
      primaryDomain: g.primaryDomain,
      accounts: g.accounts.map((a) => a.address),
      storedMb: Object.fromEntries(g.accounts.map((a) => [a.address, a.usedMb])),
      sending: [...g.domains]
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
        .map(sendingDomain),
    }));
  const page = {
    domains: toPageDomains(ctx.groups),
    onAddDomain: () => ctx.openAddDomain({ mode: "separate" }),
  };

  switch (ctx.screen.kind) {
    case "accounts":
      return <MailAccountsScreen ctx={ctx} />;
    case "domains":
      return chosen ? (
        <PrimaryDomainDetailScreen key={chosen.id} ctx={ctx} group={chosen} />
      ) : (
        <DomainsScreen ctx={ctx} />
      );
    case "sending":
      return (
        <ScopedPage ctx={ctx} page="sending" title="Sending">
          <SendingPage {...page} onViewRecords={ctx.goDomain} />
        </ScopedPage>
      );
    case "metrics":
      return (
        <ScopedPage ctx={ctx} page="metrics" title="Metrics">
          <MetricsPage {...page} />
        </ScopedPage>
      );
    case "logs":
      return (
        <ScopedPage ctx={ctx} page="logs" title="Logs">
          <LogsPage {...page} />
        </ScopedPage>
      );
    case "api-keys":
      return <ApiKeysPage organizationName={org.name} />;
    case "settings":
      return <SettingsScreen ctx={ctx} />;
    case "deployment-settings":
      return (
        <div className="flex flex-col gap-8">
          <PageHeading
            page="deployment-settings"
            title="Deployment settings"
            scope={<Scope>Every organization. Administrator only.</Scope>}
          />
          <DeploymentSettingsPage />
        </div>
      );
  }
}

/** Opens the pages on a phone. It fills its corner of the bar, so it is easy to hit. */
function MenuButton() {
  const { toggleSidebar } = useSidebar();
  return (
    <div className="flex w-12 shrink-0 border-r border-border">
      <Button
        variant="ghost"
        aria-label="Open menu"
        onClick={toggleSidebar}
        className="size-full p-0"
      >
        <Text render={<span />} tone="foreground">
          <svg aria-hidden viewBox="0 0 20 20" className="size-5" stroke="currentColor">
            <path d="M2 6.5h16M2 13.5h10" strokeWidth="1.5" />
          </svg>
        </Text>
      </Button>
    </div>
  );
}

function ConsoleShell({ ctx }: { ctx: ConsoleCtx }) {
  return (
    <Text render={<SidebarProvider className="min-h-screen" />} size="sm">
      <Sidebar>
        <SidebarHeader className="gap-0 p-0">
          <div className="flex h-12 items-center gap-2 pr-4 pl-6">
            <Logo className="size-4 shrink-0" />
            <Text variant="title" size="xs" render={<span />}>
              HAKU.
            </Text>
            <div className="ml-auto">
              <SearchButton onClick={ctx.openCommandPalette} />
            </div>
          </div>
          <DomainSelector ctx={ctx} className="h-12 border-y border-sidebar-border" />
        </SidebarHeader>

        <SidebarContent className="py-3">
          <nav aria-label="Pages">
            <SidebarMenu>
              {PAGES.map((page) => (
                <PageLink key={page.key} ctx={ctx} page={page.key} title={page.title} />
              ))}
            </SidebarMenu>
          </nav>
        </SidebarContent>

        <SidebarFooter className="gap-0 border-t border-sidebar-border p-0">
          <UserPicker ctx={ctx} />
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0">
        {/* On a phone the selector stays in reach without opening the sidebar. */}
        <div className="sticky top-0 z-10 flex h-12 items-stretch border-b border-border bg-background md:hidden">
          <MenuButton />
          <div className="flex min-w-0 flex-1">
            <DomainSelector ctx={ctx} className="pl-4" />
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-6 pb-16 md:px-10 md:py-8">
          {/* A new Organization starts every page afresh; a new domain keeps its filters. */}
          <Fragment key={ctx.org.id}>
            <CurrentPage ctx={ctx} />
          </Fragment>
        </div>
      </SidebarInset>
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Root Prototype Component (state, dialogs, command palette)
// ---------------------------------------------------------------------------

export function OpusDomainNav() {
  const {
    org: searchOrg,
    domain: searchDomain,
    screen: searchScreen,
  } = useSearch({ from: "/prototype/nav-domain" });
  const navigate = useNavigate();

  const [orgs, setOrgs] = useState<OrgData[]>(INITIAL_ORGS);
  const resolvedOrg = useMemo(() => {
    if (searchOrg) {
      const match = orgs.find((o) => o.id === `org-${searchOrg}` || o.id === searchOrg);
      if (match) return match;
    }
    return orgs[0]!;
  }, [orgs, searchOrg]);

  const screen = useMemo(() => parseScreenParam(searchScreen), [searchScreen]);
  const chosen = useMemo(() => {
    // With one domain there is nothing to choose, so it is always the chosen one.
    if (resolvedOrg.groups.length === 1) return resolvedOrg.groups[0] ?? null;
    return resolvedOrg.groups.find((g) => g.domains.some((d) => d.name === searchDomain)) ?? null;
  }, [resolvedOrg.groups, searchDomain]);
  const scopedGroups = useMemo(
    () => (chosen ? [chosen] : resolvedOrg.groups),
    [chosen, resolvedOrg.groups],
  );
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
  const [newAcctQuota, setNewAcctQuota] = useState("");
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
  const [resetEmail, setResetEmail] = useState("");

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

  // A new mail account goes on a domain in view, or on any when the chosen one is still pending.
  const allAdmittedDomains = useMemo(() => {
    const admitted = (groups: DomainGroupData[]) =>
      groups.flatMap((group) =>
        group.domains.filter((d) => !d.pending).map((domain) => ({ group, domain })),
      );
    const inView = admitted(scopedGroups);
    return inView.length > 0 ? inView : admitted(resolvedOrg.groups);
  }, [resolvedOrg.groups, scopedGroups]);

  const go = (next: {
    org?: string;
    /** A Primary Domain, or null for all of them. Left out, the choice stays. */
    domain?: string | null;
    screen?: ParsedScreen;
  }) => {
    void navigate({
      to: ".",
      search: (prev: PrototypeSearch) => ({
        ...prev,
        ...(next.org !== undefined && { org: next.org }),
        ...(next.domain !== undefined && { domain: next.domain ?? undefined }),
        ...(next.screen && { screen: serializeScreen(next.screen) }),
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

  const selectOrg = (orgId: string) => {
    const target = orgs.find((o) => o.id === orgId);
    if (!target) return;
    setExpandedLinkedDomain(null);
    go({ org: target.id, domain: null, screen: { kind: "accounts" } });
  };

  /** Changes one Primary Domain's group in the open Organization. */
  const updateGroup = (groupId: string, change: (group: DomainGroupData) => DomainGroupData) => {
    setOrgs((prev) =>
      prev.map((o) =>
        o.id === resolvedOrg.id
          ? { ...o, groups: o.groups.map((grp) => (grp.id === groupId ? change(grp) : grp)) }
          : o,
      ),
    );
  };
  /** Records that a Mail Account has a setup link waiting, and returns the link. */
  const issueSetupLink = ({ groupId, address }: { groupId: string; address: string }) => {
    updateGroup(groupId, (grp) => ({
      ...grp,
      accounts: grp.accounts.map((a) =>
        a.address === address ? { ...a, setupLinkExpiresAt: "25 Dec 2026" } : a,
      ),
    }));
    return `https://console.haku.example/mail-account/setup/${generateToken()}`;
  };

  const handleCheckDomainRecords = (targetGroupId: string, domainName: string) => {
    setCheckingDomain(domainName);
    setTimeout(() => {
      updateGroup(targetGroupId, (grp) => ({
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
      }));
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
      go({ domain: clean, screen: { kind: "domains" } });
      toast.success(`Added ${clean}`);
    } else {
      const targetGrp =
        resolvedOrg.groups.find((g) => g.id === addDomainTargetGroupId) ?? resolvedOrg.groups[0];
      if (!targetGrp) return;
      updateGroup(targetGrp.id, (grp) => ({ ...grp, domains: [...grp.domains, newDomainObj] }));
      setAddDomainOpen(false);
      setAddDomainInput("");
      // Linked domains have no page of their own: open the Primary Domain page with the new linked domain expanded
      setExpandedLinkedDomain(clean);
      go({ domain: targetGrp.primaryDomain, screen: { kind: "domains" } });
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
    const quotaMb = parseAccountQuota(newAcctQuota);
    if (quotaMb === undefined) {
      toast.error("Enter 0.1 GB or more, or leave blank for the default.");
      return;
    }
    const password = generatePassword();
    const setupLink = newAcctWithLink
      ? `https://console.haku.example/mail-account/setup/${generateToken()}`
      : null;

    const newAccount: MailAccountData = {
      address,
      domain: domain.name,
      usedMb: 0,
      quotaMb,
      lastSignIn: "never",
      createdAt: "18 Dec 2026",
      received7d: 0,
      sent7d: 0,
      trend7d: [0, 0, 0, 0, 0, 0, 0],
      setupLinkExpiresAt: setupLink ? "25 Dec 2026" : null,
    };

    updateGroup(group.id, (item) => ({
      ...item,
      accounts: [...item.accounts, newAccount].sort((a, b) => a.address.localeCompare(b.address)),
    }));

    const emailedTo = newAcctWithLink && newAcctEmail.trim() ? newAcctEmail.trim() : null;
    setCreateAcctOpen(false);
    setNewAcctLocal("");
    setNewAcctQuota("");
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
      updateGroup(deleteTarget.groupId, (grp) => ({
        ...grp,
        accounts: grp.accounts.filter((a) => a.address !== deleteTarget.address),
      }));
      toast.success(`Deleted ${deleteTarget.address}`);
    } else if (deleteTarget.kind === "domain") {
      updateGroup(deleteTarget.groupId, (grp) => ({
        ...grp,
        domains: grp.domains.filter((d) => d.name !== deleteTarget.domainName),
      }));
      if (expandedLinkedDomain === deleteTarget.domainName) setExpandedLinkedDomain(null);
      toast.success(`Deleted ${deleteTarget.domainName}`);
    } else if (deleteTarget.kind === "group") {
      setOrgs((prev) =>
        prev.map((o) =>
          o.id !== resolvedOrg.id
            ? o
            : { ...o, groups: o.groups.filter((grp) => grp.id !== deleteTarget.groupId) },
        ),
      );
      go({ domain: null });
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
    chosen,
    groups: scopedGroups,
    selectDomain: (primaryDomain) => {
      setExpandedLinkedDomain(null);
      go({
        domain: primaryDomain,
        // Choosing a domain on the Organization's settings is asking for that domain's.
        ...(screen.organization && { screen: { kind: "settings" } }),
      });
    },
    goPage: (page) => go({ screen: { kind: page } }),
    goDomain: (primaryDomain, linkedDomain) => {
      setExpandedLinkedDomain(linkedDomain ?? null);
      go({ domain: primaryDomain, screen: { kind: "domains" } });
    },
    goDomainSettings: (primaryDomain) =>
      go({ domain: primaryDomain, screen: { kind: "settings" } }),
    goSettings: ({ organization }) => go({ screen: { kind: "settings", organization } }),
    openAddDomain: (opts) => {
      const mode = opts?.mode === "link" && resolvedOrg.groups.length > 0 ? "link" : "separate";
      setAddDomainKind(mode);
      setAddDomainTargetGroupId(
        opts?.targetGroupId ?? chosen?.id ?? resolvedOrg.groups[0]?.id ?? "",
      );
      setAddDomainInput("");
      setAddDomainOpen(true);
    },
    openCreateAccount: (preselectedDomain) => {
      const match = preselectedDomain
        ? allAdmittedDomains.find((entry) => entry.domain.name === preselectedDomain)
        : undefined;
      setNewAcctDomain(match?.domain.name ?? allAdmittedDomains[0]?.domain.name ?? "");
      setNewAcctLocal("");
      setNewAcctQuota("");
      setNewAcctWithLink(false);
      setNewAcctEmail("");
      setCreateAcctOpen(true);
    },
    openAccountStats: (grpId, address) => setStatsTarget({ groupId: grpId, address }),
    openAccountQuota: (grpId, address) => {
      const grp = resolvedOrg.groups.find((g) => g.id === grpId);
      const acc = grp?.accounts.find((a) => a.address === address);
      setQuotaInput(quotaText(acc?.quotaMb ?? null));
      setQuotaTarget({ groupId: grpId, address });
    },
    openResetPassword: (grpId, address) => {
      setResetWithLink(false);
      setResetEmail("");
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
      updateGroup(grpId, (grp) => ({
        ...grp,
        primaryDomain: domainName,
        domains: grp.domains.map((d) => ({
          ...d,
          isPrimary: d.name === domainName,
        })),
      }));
      if (chosen?.id === grpId) {
        setExpandedLinkedDomain(null);
        go({ domain: domainName });
      }
      toast.success(`${domainName} is now the primary domain`);
    },
    updateOrgSettings: ({ name }) => {
      setOrgs((prev) => prev.map((o) => (o.id === resolvedOrg.id ? { ...o, name } : o)));

      toast.success("Organization settings saved");
    },
    updateGroupSettings: (grpId, patch) => {
      updateGroup(grpId, (grp) => ({ ...grp, ...patch }));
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
    ? (resolvedOrg.groups.find((g) => g.id === statsTarget.groupId) ?? null)
    : null;
  const statsAccount = statsTarget
    ? (statsGroup?.accounts.find((a) => a.address === statsTarget.address) ?? null)
    : null;

  const quotaGroup = quotaTarget
    ? (resolvedOrg.groups.find((g) => g.id === quotaTarget.groupId) ?? null)
    : null;

  return (
    <>
      <Toaster theme="dark" />

      <ConsoleShell ctx={ctx} />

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
                <SmallIcon icon={Add} />
                Create mail account
              </CommandItem>
            )}
            <CommandItem
              onSelect={() => {
                setCommandOpen(false);
                ctx.openAddDomain({ mode: "separate" });
              }}
            >
              <SmallIcon icon={Earth} />
              Add domain
            </CommandItem>
            {resolvedOrg.groups.length > 0 && (
              <CommandItem
                onSelect={() => {
                  setCommandOpen(false);
                  ctx.openAddDomain({ mode: "link" });
                }}
              >
                <SmallIcon icon={Link} />
                Link domain to existing domain
              </CommandItem>
            )}
          </CommandGroup>

          <CommandGroup heading="Pages">
            {[...PAGES, { key: "deployment-settings", title: "Deployment settings" } as const].map(
              (page) => (
                <CommandItem
                  key={page.key}
                  onSelect={() => {
                    setCommandOpen(false);
                    ctx.goPage(page.key);
                  }}
                >
                  <PageMark page={page.key} />
                  {page.title}
                </CommandItem>
              ),
            )}
          </CommandGroup>

          {resolvedOrg.groups.length > 1 && (
            <CommandGroup heading="Switch domain">
              {[null, ...resolvedOrg.groups].map((group) => {
                const attention = group && groupAttention(group);
                return (
                  <CommandItem
                    key={group?.id ?? "all"}
                    value={group ? `domain ${group.primaryDomain}` : "domain all domains"}
                    keywords={group?.domains.map((d) => d.name) ?? []}
                    data-checked={group?.id === chosen?.id}
                    onSelect={() => {
                      setCommandOpen(false);
                      if (screenScope(screen, group) === "domain") {
                        ctx.selectDomain(group?.primaryDomain ?? null);
                      } else {
                        go({ domain: group?.primaryDomain ?? null, screen: { kind: "domains" } });
                      }
                    }}
                  >
                    {group?.primaryDomain ?? "All domains"}
                    {attention && (
                      <StatusMark state={attention.state}>{attention.label}</StatusMark>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          )}

          <CommandGroup heading="Organizations">
            {orgs.map((o) => (
              <CommandItem
                key={o.id}
                value={`organization ${o.name}`}
                data-checked={o.id === resolvedOrg.id}
                onSelect={() => {
                  setCommandOpen(false);
                  ctx.selectOrg(o.id);
                }}
              >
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
              <ChoiceCards
                legend="Setup"
                value={addDomainKind}
                onChange={setAddDomainKind}
                options={[
                  {
                    value: "separate",
                    title: "Separate domain",
                    description: "Isolated mail accounts, storage quota and settings.",
                  },
                  {
                    value: "link",
                    title: "Link to an existing domain",
                    description:
                      "Shares mail accounts, storage quota and settings with a primary domain.",
                  },
                ]}
              />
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
                const newOrgId = `org-${Date.now()}`;
                const newGrpId = `grp-${Date.now()}`;
                const created: OrgData = {
                  id: newOrgId,
                  name,
                  ownerEmail: resolvedOrg.ownerEmail,
                  groups: [
                    {
                      id: newGrpId,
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
                go({ org: newOrgId, domain: null, screen: { kind: "domains" } });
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

            <AccountQuotaField
              id="new-acct-quota"
              label="Storage quota (optional)"
              value={newAcctQuota}
              onChange={setNewAcctQuota}
              defaultMb={selectedCreateEntry?.group.defaultAccountQuotaMb ?? 2048}
            />

            <SetupLinkFields
              id="new-acct-link"
              checked={newAcctWithLink}
              onCheckedChange={setNewAcctWithLink}
              email={newAcctEmail}
              onEmailChange={setNewAcctEmail}
            />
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
                value={formatStored(statsAccount.usedMb)}
                description={quotaNote(statsAccount.quotaMb ?? statsGroup.defaultAccountQuotaMb)}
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
          <FieldGroup>
            <AccountQuotaField
              id="acct-quota-gb"
              label="Storage quota"
              value={quotaInput}
              onChange={setQuotaInput}
              defaultMb={quotaGroup?.defaultAccountQuotaMb ?? 2048}
            />
          </FieldGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setQuotaTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!quotaTarget) return;
                const nextQuota = parseAccountQuota(quotaInput);
                if (nextQuota === undefined) {
                  toast.error("Enter 0.1 GB or more, or leave blank for the default.");
                  return;
                }
                updateGroup(quotaTarget.groupId, (grp) => ({
                  ...grp,
                  accounts: grp.accounts.map((a) =>
                    a.address === quotaTarget.address ? { ...a, quotaMb: nextQuota } : a,
                  ),
                }));
                toast.success(`Updated storage quota for ${quotaTarget.address}`);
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
          <FieldGroup>
            <SetupLinkFields
              id="reset-link"
              checked={resetWithLink}
              onCheckedChange={setResetWithLink}
              email={resetEmail}
              onEmailChange={setResetEmail}
            />
          </FieldGroup>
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
                  setupLink: resetWithLink ? issueSetupLink(resetPwTarget) : null,
                  emailedTo: (resetWithLink && resetEmail.trim()) || null,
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
                const url = issueSetupLink(issueLinkTarget);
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

      {/* Deletion */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        {/* Only what takes a whole mail server's mail with it asks for its name to be typed. */}
        <AlertDialogContent
          {...(deleteTarget?.kind === "group" && { confirmText: deleteTarget.primaryDomain })}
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
