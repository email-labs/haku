// PROTOTYPE (#210) round 3, pack evaluation: Tabler Icons (@tabler/icons-react v3.59.0, MIT).
// Per-icon subpath imports keep Vite dev startup fast without pulling the ~7,000-icon root barrel.
import { useId, useState, type ReactNode } from "react";
import {
  type RemixiconComponentType,
  RiAddLine,
  RiArrowDownSLine,
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiArrowUpSLine,
  RiCheckLine,
  RiCloseLine,
  RiContrast2Line,
  RiDashboardLine,
  RiDeleteBinLine,
  RiExpandUpDownLine,
  RiEyeLine,
  RiEyeOffLine,
  RiFileCopyLine,
  RiFilter3Line,
  RiGlobalLine,
  RiInboxLine,
  RiMailLine,
  RiMore2Line,
  RiMoreLine,
  RiRefreshLine,
  RiSearchLine,
  RiSettings3Line,
  RiSideBarLine,
} from "@remixicon/react";
import type { TablerIcon } from "@tabler/icons-react";
import IconCheck from "@tabler/icons-react/icons/IconCheck";
import IconChevronDown from "@tabler/icons-react/icons/IconChevronDown";
import IconChevronLeft from "@tabler/icons-react/icons/IconChevronLeft";
import IconChevronRight from "@tabler/icons-react/icons/IconChevronRight";
import IconChevronUp from "@tabler/icons-react/icons/IconChevronUp";
import IconContrast from "@tabler/icons-react/icons/IconContrast";
import IconContrastFilled from "@tabler/icons-react/icons/IconContrastFilled";
import IconCopy from "@tabler/icons-react/icons/IconCopy";
import IconCopyFilled from "@tabler/icons-react/icons/IconCopyFilled";
import IconDashboard from "@tabler/icons-react/icons/IconDashboard";
import IconDots from "@tabler/icons-react/icons/IconDots";
import IconDotsVertical from "@tabler/icons-react/icons/IconDotsVertical";
import IconEye from "@tabler/icons-react/icons/IconEye";
import IconEyeFilled from "@tabler/icons-react/icons/IconEyeFilled";
import IconEyeOff from "@tabler/icons-react/icons/IconEyeOff";
import IconFiles from "@tabler/icons-react/icons/IconFiles";
import IconFilter2 from "@tabler/icons-react/icons/IconFilter2";
import IconInbox from "@tabler/icons-react/icons/IconInbox";
import IconKey from "@tabler/icons-react/icons/IconKey";
import IconLayoutSidebar from "@tabler/icons-react/icons/IconLayoutSidebar";
import IconLayoutSidebarFilled from "@tabler/icons-react/icons/IconLayoutSidebarFilled";
import IconMail from "@tabler/icons-react/icons/IconMail";
import IconMailFilled from "@tabler/icons-react/icons/IconMailFilled";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import IconRefresh from "@tabler/icons-react/icons/IconRefresh";
import IconSearch from "@tabler/icons-react/icons/IconSearch";
import IconSelector from "@tabler/icons-react/icons/IconSelector";
import IconSend from "@tabler/icons-react/icons/IconSend";
import IconServer from "@tabler/icons-react/icons/IconServer";
import IconSettings from "@tabler/icons-react/icons/IconSettings";
import IconSettings2 from "@tabler/icons-react/icons/IconSettings2";
import IconSettingsFilled from "@tabler/icons-react/icons/IconSettingsFilled";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import IconTrashFilled from "@tabler/icons-react/icons/IconTrashFilled";
import IconWorld from "@tabler/icons-react/icons/IconWorld";
import IconX from "@tabler/icons-react/icons/IconX";
import { Badge } from "@haku/ui/components/badge";
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@haku/ui/components/input-group";
import { Label } from "@haku/ui/components/label";
import {
  PageHeader,
  PageHeaderDescription,
  PageHeaderRow,
  PageHeaderTitle,
} from "@haku/ui/components/page-header";
import { SegmentedControl } from "@haku/ui/components/segmented-control";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@haku/ui/components/sidebar";
import { Text } from "@haku/ui/components/text";
import { useCopy } from "@haku/ui/hooks/use-copy";
import { AsciiIcon } from "../ascii-icons/ascii-icon";
import type { AsciiIconName } from "../ascii-icons/coverage";

type StrokeChoice = "1.25" | "1.5" | "1.75" | "2";
type JoinPreset = "square" | "butt" | "round";
type MatchGrade = "exact" | "close" | "nuance";

type MappingRow = {
  remixName: string;
  RemixIcon: RemixiconComponentType;
  usedIn: string;
  tablerName: string;
  TablerIcon: TablerIcon;
  grade: MatchGrade;
  note: string;
  altName?: string;
  AltIcon?: TablerIcon;
};

const JOIN_SETTINGS: Record<
  JoinPreset,
  { label: string; cap: "square" | "butt" | "round"; join: "miter" | "round" }
> = {
  square: { label: "square / miter (rec.)", cap: "square", join: "miter" },
  butt: { label: "butt / miter", cap: "butt", join: "miter" },
  round: { label: "round / round (default)", cap: "round", join: "round" },
};

const STROKE_OPTIONS: { value: StrokeChoice; label: string }[] = [
  { value: "1.25", label: "1.25" },
  { value: "1.5", label: "1.5" },
  { value: "1.75", label: "1.75 (rec.)" },
  { value: "2", label: "2 (default)" },
];

/** Every Remix icon imported in packages/ui/src today (12 unique icons). */
const UI_PACKAGE_ICONS: readonly MappingRow[] = [
  {
    remixName: "RiArrowLeftSLine",
    RemixIcon: RiArrowLeftSLine,
    usedIn: "pagination",
    tablerName: "IconChevronLeft",
    TablerIcon: IconChevronLeft,
    grade: "exact",
    note: "Clean match; candidate for text glyph ‹.",
  },
  {
    remixName: "RiArrowRightSLine",
    RemixIcon: RiArrowRightSLine,
    usedIn: "breadcrumb, dropdown-menu, pagination",
    tablerName: "IconChevronRight",
    TablerIcon: IconChevronRight,
    grade: "exact",
    note: "Clean match; Sidebar/Ledger already use ›.",
  },
  {
    remixName: "RiArrowUpSLine",
    RemixIcon: RiArrowUpSLine,
    usedIn: "select",
    tablerName: "IconChevronUp",
    TablerIcon: IconChevronUp,
    grade: "exact",
    note: "Crisp 45° arms on 24px grid.",
  },
  {
    remixName: "RiArrowDownSLine",
    RemixIcon: RiArrowDownSLine,
    usedIn: "combobox, select",
    tablerName: "IconChevronDown",
    TablerIcon: IconChevronDown,
    grade: "exact",
    note: "Crisp 45° arms; sharp vertex with miter join.",
  },
  {
    remixName: "RiCheckLine",
    RemixIcon: RiCheckLine,
    usedIn: "code-block, combobox, command, copy-field, dropdown-menu, select",
    tablerName: "IconCheck",
    TablerIcon: IconCheck,
    grade: "exact",
    note: "Very clear at 16px and 13.5px (icon-xs).",
  },
  {
    remixName: "RiCloseLine",
    RemixIcon: RiCloseLine,
    usedIn: "combobox, dialog, sheet",
    tablerName: "IconX",
    TablerIcon: IconX,
    grade: "exact",
    note: "Exact match; square cap sharpens ends.",
  },
  {
    remixName: "RiMoreLine",
    RemixIcon: RiMoreLine,
    usedIn: "breadcrumb",
    tablerName: "IconDots",
    TablerIcon: IconDots,
    grade: "nuance",
    note: "Stroked rings instead of Remix solid dots; reads slightly airy at 16px below stroke 1.75.",
  },
  {
    remixName: "RiSearchLine",
    RemixIcon: RiSearchLine,
    usedIn: "command",
    tablerName: "IconSearch",
    TablerIcon: IconSearch,
    grade: "exact",
    note: "Clean circle and 45° stem; reads sharply at 16px.",
  },
  {
    remixName: "RiFileCopyLine",
    RemixIcon: RiFileCopyLine,
    usedIn: "code-block, copy-field",
    tablerName: "IconCopy",
    TablerIcon: IconCopy,
    grade: "nuance",
    note: "Rounded overlapping cards (r=2.67 in path) vs Remix square sheets; IconFiles is dog-eared but busier at 16px.",
    altName: "IconFiles",
    AltIcon: IconFiles,
  },
  {
    remixName: "RiEyeLine",
    RemixIcon: RiEyeLine,
    usedIn: "copy-field",
    tablerName: "IconEye",
    TablerIcon: IconEye,
    grade: "exact",
    note: "Open pupil stays legible even inside icon-xs CopyField.",
  },
  {
    remixName: "RiEyeOffLine",
    RemixIcon: RiEyeOffLine,
    usedIn: "copy-field",
    tablerName: "IconEyeOff",
    TablerIcon: IconEyeOff,
    grade: "exact",
    note: "Diagonal slash with clean break; avoids mud at stroke 1.75.",
  },
  {
    remixName: "RiSideBarLine",
    RemixIcon: RiSideBarLine,
    usedIn: "sidebar",
    tablerName: "IconLayoutSidebar",
    TablerIcon: IconLayoutSidebar,
    grade: "nuance",
    note: "Same layout metaphor, but outer frame has baked-in 2px rounded corners.",
  },
];

/** Additional Remix icons used in console-demo, components-gallery, and playground chrome (12 icons). */
const CONSOLE_ICONS: readonly MappingRow[] = [
  {
    remixName: "RiAddLine",
    RemixIcon: RiAddLine,
    usedIn: "console-demo, components-gallery",
    tablerName: "IconPlus",
    TablerIcon: IconPlus,
    grade: "exact",
    note: "Clean orthogonal cross; candidate for text glyph +.",
  },
  {
    remixName: "RiDeleteBinLine",
    RemixIcon: RiDeleteBinLine,
    usedIn: "console-demo, components-gallery",
    tablerName: "IconTrash",
    TablerIcon: IconTrash,
    grade: "exact",
    note: "Slightly tight inner slats at 16px; stroke 1.75 keeps gaps open.",
  },
  {
    remixName: "RiGlobalLine",
    RemixIcon: RiGlobalLine,
    usedIn: "console-demo, components-gallery",
    tablerName: "IconWorld",
    TablerIcon: IconWorld,
    grade: "exact",
    note: "Use IconWorld (meridian sphere), not IconGlobe (desk stand).",
  },
  {
    remixName: "RiMailLine",
    RemixIcon: RiMailLine,
    usedIn: "console-demo, components-gallery",
    tablerName: "IconMail",
    TablerIcon: IconMail,
    grade: "close",
    note: "Clean envelope; 2px corner arcs are baked into the outer box.",
  },
  {
    remixName: "RiInboxLine",
    RemixIcon: RiInboxLine,
    usedIn: "console-demo",
    tablerName: "IconInbox",
    TablerIcon: IconInbox,
    grade: "close",
    note: "Same tray notch; 2px corner arcs baked into outer box.",
  },
  {
    remixName: "RiSettings3Line",
    RemixIcon: RiSettings3Line,
    usedIn: "console-demo, components-gallery",
    tablerName: "IconSettings2",
    TablerIcon: IconSettings2,
    grade: "exact",
    note: "Hex nut twins RiSettings3Line; IconSettings is the 8-tooth gear.",
    altName: "IconSettings",
    AltIcon: IconSettings,
  },
  {
    remixName: "RiFilter3Line",
    RemixIcon: RiFilter3Line,
    usedIn: "console-demo",
    tablerName: "IconFilter2",
    TablerIcon: IconFilter2,
    grade: "exact",
    note: "Three centered bars match RiFilter3Line; IconFilter is a funnel.",
  },
  {
    remixName: "RiRefreshLine",
    RemixIcon: RiRefreshLine,
    usedIn: "console-demo, components-gallery",
    tablerName: "IconRefresh",
    TablerIcon: IconRefresh,
    grade: "exact",
    note: "Dual opposing arcs; arrowheads stay legible at 16px.",
  },
  {
    remixName: "RiDashboardLine",
    RemixIcon: RiDashboardLine,
    usedIn: "console-demo",
    tablerName: "IconDashboard",
    TablerIcon: IconDashboard,
    grade: "exact",
    note: "Gauge matches RiDashboardLine (IconLayoutDashboard also exists).",
  },
  {
    remixName: "RiExpandUpDownLine",
    RemixIcon: RiExpandUpDownLine,
    usedIn: "console-demo",
    tablerName: "IconSelector",
    TablerIcon: IconSelector,
    grade: "exact",
    note: "Identical stacked up/down chevrons.",
  },
  {
    remixName: "RiMore2Line",
    RemixIcon: RiMore2Line,
    usedIn: "components-gallery",
    tablerName: "IconDotsVertical",
    TablerIcon: IconDotsVertical,
    grade: "nuance",
    note: "Stroked rings rather than solid dots; vertical twin of IconDots.",
  },
  {
    remixName: "RiContrast2Line",
    RemixIcon: RiContrast2Line,
    usedIn: "preview-app/main (theme toggle)",
    tablerName: "IconContrast",
    TablerIcon: IconContrast,
    grade: "nuance",
    note: "Inner semicircle is outline; IconContrastFilled matches Remix half-fill.",
    altName: "IconContrastFilled",
    AltIcon: IconContrastFilled,
  },
];

const ASCII_FAMILY_PAIRS: readonly {
  ascii: AsciiIconName;
  label: string;
  tablerName: string;
  Icon: TablerIcon;
}[] = [
  { ascii: "mail", label: "Mail", tablerName: "IconMail", Icon: IconMail },
  { ascii: "inbox", label: "Inbox", tablerName: "IconInbox", Icon: IconInbox },
  { ascii: "globe", label: "Domains", tablerName: "IconWorld", Icon: IconWorld },
  { ascii: "search", label: "Search", tablerName: "IconSearch", Icon: IconSearch },
  { ascii: "settings", label: "Settings", tablerName: "IconSettings", Icon: IconSettings },
  { ascii: "trash", label: "Delete", tablerName: "IconTrash", Icon: IconTrash },
  { ascii: "check", label: "Check", tablerName: "IconCheck", Icon: IconCheck },
  { ascii: "close", label: "Close", tablerName: "IconX", Icon: IconX },
  { ascii: "more", label: "More", tablerName: "IconDots", Icon: IconDots },
  { ascii: "send", label: "Send", tablerName: "IconSend", Icon: IconSend },
  { ascii: "server", label: "Instance", tablerName: "IconServer", Icon: IconServer },
  { ascii: "key", label: "API key", tablerName: "IconKey", Icon: IconKey },
];

const FILLED_SAMPLES: readonly {
  label: string;
  outlineName: string;
  Outline: TablerIcon;
  filledName?: string;
  Filled?: TablerIcon;
}[] = [
  {
    label: "Mail",
    outlineName: "IconMail",
    Outline: IconMail,
    filledName: "IconMailFilled",
    Filled: IconMailFilled,
  },
  {
    label: "Copy",
    outlineName: "IconCopy",
    Outline: IconCopy,
    filledName: "IconCopyFilled",
    Filled: IconCopyFilled,
  },
  {
    label: "Eye",
    outlineName: "IconEye",
    Outline: IconEye,
    filledName: "IconEyeFilled",
    Filled: IconEyeFilled,
  },
  {
    label: "Settings",
    outlineName: "IconSettings",
    Outline: IconSettings,
    filledName: "IconSettingsFilled",
    Filled: IconSettingsFilled,
  },
  {
    label: "Trash",
    outlineName: "IconTrash",
    Outline: IconTrash,
    filledName: "IconTrashFilled",
    Filled: IconTrashFilled,
  },
  {
    label: "Sidebar",
    outlineName: "IconLayoutSidebar",
    Outline: IconLayoutSidebar,
    filledName: "IconLayoutSidebarFilled",
    Filled: IconLayoutSidebarFilled,
  },
  {
    label: "Check",
    outlineName: "IconCheck",
    Outline: IconCheck,
  },
  {
    label: "Search",
    outlineName: "IconSearch",
    Outline: IconSearch,
  },
];

const SIDEBAR_ITEMS: readonly {
  key: string;
  label: string;
  Icon: TablerIcon;
  ascii?: AsciiIconName;
  count?: number;
  summary: string;
}[] = [
  {
    key: "overview",
    label: "Overview",
    Icon: IconDashboard,
    ascii: "server",
    summary: "Instance throughput, queue depth, and delivery status.",
  },
  {
    key: "inbox",
    label: "Inbox",
    Icon: IconInbox,
    ascii: "inbox",
    count: 38,
    summary: "Inbound messages across all verified domains in this instance.",
  },
  {
    key: "sent",
    label: "Sent",
    Icon: IconMail,
    ascii: "mail",
    summary: "Outbound SMTP and API deliveries with SPF/DKIM status.",
  },
  {
    key: "domains",
    label: "Domains",
    Icon: IconWorld,
    ascii: "globe",
    count: 4,
    summary: "DNS verification records, DKIM selectors, and bounce domains.",
  },
  {
    key: "filters",
    label: "Filters",
    Icon: IconFilter2,
    count: 2,
    summary: "Inbound routing rules and suppression rules.",
  },
  {
    key: "settings",
    label: "Settings",
    Icon: IconSettings2,
    ascii: "settings",
    summary: "Instance credentials, webhooks, and retention limits.",
  },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <Text variant="kicker" level={2} size="xs">
        {title}
      </Text>
      {children}
    </section>
  );
}

function GradeBadge({ grade }: { grade: MatchGrade }) {
  if (grade === "exact") {
    return (
      <Badge variant="outline">
        <Text variant="label" size="xs" tone="success">
          Exact
        </Text>
      </Badge>
    );
  }
  if (grade === "close") {
    return (
      <Badge variant="outline">
        <Text variant="label" size="xs" tone="info">
          Close
        </Text>
      </Badge>
    );
  }
  return (
    <Badge variant="outline">
      <Text variant="label" size="xs" tone="warning">
        Nuance
      </Text>
    </Badge>
  );
}

/** Exact-pixel icon cell so 112.5% root font size (1rem = 18px) never distorts 16px / 20px inspection. */
function ExactPair({
  size,
  RemixIcon,
  TablerComp,
  stroke,
  cap,
  join,
}: {
  size: 16 | 20;
  RemixIcon: RemixiconComponentType;
  TablerComp: TablerIcon;
  stroke: number;
  cap: "square" | "butt" | "round";
  join: "miter" | "round";
}) {
  const box = { width: size, height: size };
  return (
    <div className="inline-flex items-center gap-3">
      <Text
        render={<span className="inline-flex items-center justify-center border border-border p-1.5" />}
        tone="muted"
        title={`Remix at ${size}px`}
      >
        <RemixIcon size={size} style={box} aria-hidden />
      </Text>
      <Text
        render={<span className="inline-flex items-center justify-center border border-input bg-card p-1.5" />}
        tone="foreground"
        title={`Tabler at ${size}px`}
      >
        <TablerComp
          size={size}
          stroke={stroke}
          strokeLinecap={cap}
          strokeLinejoin={join}
          style={box}
          aria-hidden
        />
      </Text>
    </div>
  );
}

function MappingTable({
  heading,
  rows,
  stroke,
  cap,
  join,
}: {
  heading: string;
  rows: readonly MappingRow[];
  stroke: number;
  cap: "square" | "butt" | "round";
  join: "miter" | "round";
}) {
  return (
    <div className="flex flex-col gap-2">
      <Text variant="heading" level={3} size="sm">
        {heading}
      </Text>
      <div className="overflow-x-auto border border-border">
        <table className="w-full border-collapse">
          <thead className="border-b border-border bg-muted">
            <tr>
              {[
                "Remix icon & usage",
                "Tabler icon",
                "16px (Remix / Tabler)",
                "20px (Remix / Tabler)",
                "Match",
                "Notes",
              ].map((col) => (
                <th key={col} scope="col" className="px-3 py-2 text-left whitespace-nowrap">
                  <Text variant="label" size="xs" tone="muted">
                    {col}
                  </Text>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.remixName} className="border-b border-border last:border-b-0">
                <th
                  scope="row"
                  aria-label={row.remixName}
                  className="px-3 py-3 text-left font-normal"
                >
                  <div className="flex flex-col gap-1">
                    <Text variant="code" size="xs">
                      {row.remixName}
                    </Text>
                    <Text variant="caption" size="xs" tone="muted">
                      {row.usedIn}
                    </Text>
                  </div>
                </th>
                <td className="px-3 py-3">
                  <div className="flex flex-col gap-1">
                    <Text variant="code" size="xs">
                      {row.tablerName}
                    </Text>
                    {row.altName && row.AltIcon && (
                      <div className="inline-flex items-center gap-1.5">
                        <Text variant="caption" size="xs" tone="muted">
                          alt: {row.altName}
                        </Text>
                        <Text render={<span className="inline-flex items-center" />} tone="muted">
                          <row.AltIcon
                            size={16}
                            stroke={stroke}
                            strokeLinecap={cap}
                            strokeLinejoin={join}
                            style={{ width: 16, height: 16 }}
                            aria-hidden
                          />
                        </Text>
                      </div>
                    )}
                  </div>
                </td>
                <td className="px-3 py-3 whitespace-nowrap">
                  <ExactPair
                    size={16}
                    RemixIcon={row.RemixIcon}
                    TablerComp={row.TablerIcon}
                    stroke={stroke}
                    cap={cap}
                    join={join}
                  />
                </td>
                <td className="px-3 py-3 whitespace-nowrap">
                  <ExactPair
                    size={20}
                    RemixIcon={row.RemixIcon}
                    TablerComp={row.TablerIcon}
                    stroke={stroke}
                    cap={cap}
                    join={join}
                  />
                </td>
                <td className="px-3 py-3 whitespace-nowrap">
                  <GradeBadge grade={row.grade} />
                </td>
                <td className="px-3 py-3">
                  <Text size="xs" tone="muted">
                    {row.note}
                  </Text>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Built from the exact @haku/ui CopyField primitives, swapping Remix icons for Tabler. */
function TablerCopyField({
  value,
  label,
  secret = false,
  stroke,
  cap,
  join,
}: {
  value: string;
  label: string;
  secret?: boolean;
  stroke: number;
  cap: "square" | "butt" | "round";
  join: "miter" | "round";
}) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);
  const { copied, copy } = useCopy();
  const masked = secret && !revealed;
  const noun = label.toLowerCase();

  return (
    <div data-slot="copy-field" className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <InputGroup>
        <InputGroupInput
          id={id}
          readOnly
          value={masked ? "•".repeat(Math.min(value.length, 32)) : value}
          autoComplete="off"
          data-1p-ignore
          data-lpignore="true"
          spellCheck={false}
          onFocus={(e) => !masked && e.currentTarget.select()}
          className="truncate"
        />
        <InputGroupAddon align="inline-end" className="gap-1">
          {secret && (
            <InputGroupButton
              size="icon-xs"
              aria-label={revealed ? `Hide ${noun}` : `Show ${noun}`}
              aria-pressed={revealed}
              onClick={() => setRevealed((r) => !r)}
            >
              {revealed ? (
                <IconEyeOff stroke={stroke} strokeLinecap={cap} strokeLinejoin={join} aria-hidden />
              ) : (
                <IconEye stroke={stroke} strokeLinecap={cap} strokeLinejoin={join} aria-hidden />
              )}
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            {copied ? (
              <IconCheck stroke={stroke} strokeLinecap={cap} strokeLinejoin={join} aria-hidden />
            ) : (
              <IconCopy stroke={stroke} strokeLinecap={cap} strokeLinejoin={join} aria-hidden />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <output className="sr-only">{copied ? "Copied to clipboard" : ""}</output>
    </div>
  );
}

export function VariantPackTabler() {
  const [strokeChoice, setStrokeChoice] = useState<StrokeChoice>("1.75");
  const [joinPreset, setJoinPreset] = useState<JoinPreset>("square");
  const [activeNav, setActiveNav] = useState("inbox");
  const [navOpen, setNavOpen] = useState(true);

  const stroke = Number(strokeChoice);
  const { cap, join } = JOIN_SETTINGS[joinPreset];
  const currentNav = SIDEBAR_ITEMS.find((item) => item.key === activeNav) ?? SIDEBAR_ITEMS[1]!;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 bg-background px-4 py-8 pb-16 md:px-10">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Tabler Icons</PageHeaderTitle>
            <PageHeaderDescription>
              Round 3 pack evaluation for #210: @tabler/icons-react v3.59.0 (MIT) against Haku&apos;s
              current Remix Icon usage, coverage-ASCII icons, and live @haku/ui controls.
            </PageHeaderDescription>
          </div>
          <Badge variant="outline">MIT · 6,991 icons</Badge>
        </PageHeaderRow>
      </PageHeader>

      <Section title="Pack assessment">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="flex flex-col gap-2 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="sm">
              Licence &amp; catalogue
            </Text>
            <Text size="xs" tone="muted">
              MIT licence (AGPL-3.0-compatible). The installed v3.59.0 package ships 6,991 React
              components: 5,618 outline icons and 1,373 filled icons on a uniform 24×24 viewBox,
              drawn in <Text variant="code">currentColor</Text>.
            </Text>
          </div>
          <div className="flex flex-col gap-2 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="sm">
              Coverage &amp; 16px sharpness
            </Text>
            <Text size="xs" tone="muted">
              24/24 covered (12/12 in <Text variant="code">@haku/ui</Text>, 12/12 in console/demo)
              with zero missing icons. At 16px (2/3 of 24px), default <Text variant="code">stroke=2</Text>{" "}
              and round caps feel slightly soft; <Text variant="code">stroke=1.75</Text> with{" "}
              <Text variant="code">square</Text>/<Text variant="code">miter</Text> reads crisp, though
              2px rounded box corners stay baked into container paths.
            </Text>
          </div>
          <div className="flex flex-col gap-2 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="sm">
              Tree-shaking &amp; verdict
            </Text>
            <Text size="xs" tone="muted">
              Sets <Text variant="code">sideEffects: false</Text> for prod tree-shaking, but the
              root barrel re-exports ~7,000 icons (slow Vite dev starts). Import via official subpath{" "}
              <Text variant="code">@tabler/icons-react/icons/Icon*</Text> behind a tiny wrapper.
              Verdict: strong, low-risk Remix replacement if 2px box radii are acceptable.
            </Text>
          </div>
        </div>
      </Section>

      <Section title="Pack options for Haku's monochrome, square-corner, CommitMono look">
        <div className="flex flex-col gap-6 border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex flex-col gap-1.5">
              <Text variant="label" size="xs" tone="muted">
                Stroke width (drives table &amp; demos below)
              </Text>
              <SegmentedControl
                aria-label="Tabler stroke width"
                value={strokeChoice}
                onValueChange={(v) => setStrokeChoice(v as StrokeChoice)}
                options={STROKE_OPTIONS}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Text variant="label" size="xs" tone="muted">
                strokeLinecap / strokeLinejoin
              </Text>
              <SegmentedControl
                aria-label="Tabler linecap and linejoin"
                value={joinPreset}
                onValueChange={(v) => setJoinPreset(v as JoinPreset)}
                options={[
                  { value: "square", label: JOIN_SETTINGS.square.label },
                  { value: "butt", label: JOIN_SETTINGS.butt.label },
                  { value: "round", label: JOIN_SETTINGS.round.label },
                ]}
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-border bg-background">
            <table className="w-full border-collapse">
              <thead className="border-b border-border bg-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left">
                    <Text variant="label" size="xs" tone="muted">
                      Preset
                    </Text>
                  </th>
                  <th scope="col" className="px-3 py-2 text-left">
                    <Text variant="label" size="xs" tone="muted">
                      16px exact + CommitMono
                    </Text>
                  </th>
                  <th scope="col" className="px-3 py-2 text-left">
                    <Text variant="label" size="xs" tone="muted">
                      20px exact + CommitMono
                    </Text>
                  </th>
                  <th scope="col" className="px-3 py-2 text-left">
                    <Text variant="label" size="xs" tone="muted">
                      32px detail (cap &amp; join check)
                    </Text>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    {
                      label: "stroke 1.25 · square/miter",
                      s: 1.25,
                      c: "square" as const,
                      j: "miter" as const,
                      rec: false,
                      note: "Hairline; fades slightly at 16px",
                    },
                    {
                      label: "stroke 1.5 · square/miter",
                      s: 1.5,
                      c: "square" as const,
                      j: "miter" as const,
                      rec: false,
                      note: "1.0 CSS px at 16px; crisp on HiDPI, light in dark mode",
                    },
                    {
                      label: "stroke 1.75 · square/miter",
                      s: 1.75,
                      c: "square" as const,
                      j: "miter" as const,
                      rec: true,
                      note: "Matches CommitMono stem weight; sharp chevrons and X",
                    },
                    {
                      label: "stroke 2.0 · round/round",
                      s: 2,
                      c: "round" as const,
                      j: "round" as const,
                      rec: false,
                      note: "Tabler default; heavier and rounder than Haku",
                    },
                  ] as const
                ).map((preset) => (
                  <tr
                    key={preset.label}
                    className={
                      preset.rec
                        ? "border-b border-border bg-muted/40 last:border-b-0"
                        : "border-b border-border last:border-b-0"
                    }
                  >
                    <th
                      scope="row"
                      aria-label={preset.label}
                      className="px-3 py-3 text-left font-normal"
                    >
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <Text variant="code" size="xs">
                            {preset.label}
                          </Text>
                          {preset.rec && <Badge variant="default">Recommended</Badge>}
                        </div>
                        <Text variant="caption" size="xs" tone="muted">
                          {preset.note}
                        </Text>
                      </div>
                    </th>
                    <td
                      aria-label={`${preset.label} at 16px`}
                      className="px-3 py-3 whitespace-nowrap"
                    >
                      <div className="inline-flex items-center gap-3">
                        <Text render={<span className="inline-flex items-center gap-1.5" />} size="xs">
                          <IconCopy
                            size={16}
                            stroke={preset.s}
                            strokeLinecap={preset.c}
                            strokeLinejoin={preset.j}
                            style={{ width: 16, height: 16 }}
                            aria-hidden
                          />
                          Copy
                        </Text>
                        <Text render={<span className="inline-flex items-center gap-1.5" />} size="xs">
                          <IconSearch
                            size={16}
                            stroke={preset.s}
                            strokeLinecap={preset.c}
                            strokeLinejoin={preset.j}
                            style={{ width: 16, height: 16 }}
                            aria-hidden
                          />
                          Search
                        </Text>
                        <Text render={<span className="inline-flex items-center gap-1.5" />} size="xs">
                          <IconSettings
                            size={16}
                            stroke={preset.s}
                            strokeLinecap={preset.c}
                            strokeLinejoin={preset.j}
                            style={{ width: 16, height: 16 }}
                            aria-hidden
                          />
                          Settings
                        </Text>
                      </div>
                    </td>
                    <td
                      aria-label={`${preset.label} at 20px`}
                      className="px-3 py-3 whitespace-nowrap"
                    >
                      <div className="inline-flex items-center gap-3">
                        <Text render={<span className="inline-flex items-center gap-1.5" />} size="sm">
                          <IconMail
                            size={20}
                            stroke={preset.s}
                            strokeLinecap={preset.c}
                            strokeLinejoin={preset.j}
                            style={{ width: 20, height: 20 }}
                            aria-hidden
                          />
                          Mail
                        </Text>
                        <Text render={<span className="inline-flex items-center gap-1.5" />} size="sm">
                          <IconWorld
                            size={20}
                            stroke={preset.s}
                            strokeLinecap={preset.c}
                            strokeLinejoin={preset.j}
                            style={{ width: 20, height: 20 }}
                            aria-hidden
                          />
                          Domains
                        </Text>
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <Text render={<span className="inline-flex items-center gap-2" />} tone="foreground">
                        <IconChevronRight
                          size={32}
                          stroke={preset.s}
                          strokeLinecap={preset.c}
                          strokeLinejoin={preset.j}
                          style={{ width: 32, height: 32 }}
                          aria-hidden
                        />
                        <IconX
                          size={32}
                          stroke={preset.s}
                          strokeLinecap={preset.c}
                          strokeLinejoin={preset.j}
                          style={{ width: 32, height: 32 }}
                          aria-hidden
                        />
                        <IconFilter2
                          size={32}
                          stroke={preset.s}
                          strokeLinecap={preset.c}
                          strokeLinejoin={preset.j}
                          style={{ width: 32, height: 32 }}
                          aria-hidden
                        />
                        <IconLayoutSidebar
                          size={32}
                          stroke={preset.s}
                          strokeLinecap={preset.c}
                          strokeLinejoin={preset.j}
                          style={{ width: 32, height: 32 }}
                          aria-hidden
                        />
                      </Text>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-2 border border-border bg-background p-3">
              <Text variant="label" size="xs" tone="muted">
                Outline vs Filled (1,373 of 5,618 have *Filled twins — outline must be primary)
              </Text>
              <div className="flex flex-wrap gap-3">
                {FILLED_SAMPLES.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center gap-2 border border-border px-2 py-1.5"
                  >
                    <Text render={<span className="inline-flex items-center" />} tone="foreground">
                      <item.Outline
                        size={16}
                        stroke={stroke}
                        strokeLinecap={cap}
                        strokeLinejoin={join}
                        style={{ width: 16, height: 16 }}
                        aria-hidden
                      />
                    </Text>
                    {item.Filled ? (
                      <Text render={<span className="inline-flex items-center" />} tone="foreground">
                        <item.Filled size={16} style={{ width: 16, height: 16 }} aria-hidden />
                      </Text>
                    ) : (
                      <Text variant="caption" size="xs" tone="muted">
                        —
                      </Text>
                    )}
                    <Text variant="caption" size="xs" tone="muted">
                      {item.label}
                    </Text>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2 border border-border bg-background p-3">
              <Text variant="label" size="xs" tone="muted">
                currentColor inheritance across Haku tones (toggle theme top-right)
              </Text>
              <div className="flex flex-wrap items-center gap-4 py-1">
                {(
                  [
                    { tone: "foreground", label: "foreground", Icon: IconMail },
                    { tone: "muted", label: "muted", Icon: IconInbox },
                    { tone: "success", label: "success", Icon: IconCheck },
                    { tone: "warning", label: "warning", Icon: IconRefresh },
                    { tone: "destructive", label: "destructive", Icon: IconTrash },
                    { tone: "info", label: "info", Icon: IconWorld },
                  ] as const
                ).map(({ tone, label, Icon }) => (
                  <Text
                    key={tone}
                    render={<span className="inline-flex items-center gap-1.5" />}
                    size="xs"
                    tone={tone}
                  >
                    <Icon
                      size={16}
                      stroke={stroke}
                      strokeLinecap={cap}
                      strokeLinejoin={join}
                      style={{ width: 16, height: 16 }}
                      aria-hidden
                    />
                    {label}
                  </Text>
                ))}
              </div>
            </div>
          </div>
        </div>
      </Section>

      <Section title="Remix Icon → Tabler Icons mapping (exact 16px and 20px)">
        <Text size="xs" tone="muted">
          Root font size is 112.5% (1rem = 18px), so icons in this table are pinned to exact CSS 16px
          and 20px boxes. Left swatch is current Remix Icon (muted); right swatch is Tabler Icons
          with your selected stroke ({stroke}) and {cap}/{join} caps.
        </Text>
        <div className="flex flex-col gap-6">
          <MappingTable
            heading="@haku/ui package components (packages/ui/src — 12 of 12 mapped)"
            rows={UI_PACKAGE_ICONS}
            stroke={stroke}
            cap={cap}
            join={join}
          />
          <MappingTable
            heading="Console & playground icons (packages/ui/preview-app — 12 of 12 mapped)"
            rows={CONSOLE_ICONS}
            stroke={stroke}
            cap={cap}
            join={join}
          />
        </div>
      </Section>

      <Section title="Family check: Tabler next to large coverage-ASCII AsciiIcon">
        <Text size="xs" tone="muted">
          Each card pairs Haku&apos;s animated coverage-ASCII icon at 64px with the corresponding
          Tabler icon at 20px and 16px. Hover a card to trigger AsciiIcon motion. Note how silhouettes
          align closely, while Tabler&apos;s 2px corner radii feel slightly softer than the ASCII
          character grid.
        </Text>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
          {ASCII_FAMILY_PAIRS.map((pair) => (
            <div
              key={pair.ascii}
              className="flex flex-col justify-between gap-3 border border-border bg-card p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <Text variant="label" size="xs" tone="foreground">
                  {pair.label}
                </Text>
                <Text variant="caption" size="xs" tone="muted">
                  {pair.tablerName}
                </Text>
              </div>
              <div className="flex items-end justify-between gap-4 py-2">
                <Text render={<span className="inline-flex items-center" />} tone="foreground">
                  <AsciiIcon name={pair.ascii} size={64} />
                </Text>
                <div className="flex flex-col items-end gap-2">
                  <div className="inline-flex items-center gap-2">
                    <Text variant="caption" size="xs" tone="muted">
                      20px
                    </Text>
                    <Text render={<span className="inline-flex items-center" />} tone="foreground">
                      <pair.Icon
                        size={20}
                        stroke={stroke}
                        strokeLinecap={cap}
                        strokeLinejoin={join}
                        style={{ width: 20, height: 20 }}
                        aria-hidden
                      />
                    </Text>
                  </div>
                  <div className="inline-flex items-center gap-2">
                    <Text variant="caption" size="xs" tone="muted">
                      16px
                    </Text>
                    <Text render={<span className="inline-flex items-center" />} tone="foreground">
                      <pair.Icon
                        size={16}
                        stroke={stroke}
                        strokeLinecap={cap}
                        strokeLinejoin={join}
                        style={{ width: 16, height: 16 }}
                        aria-hidden
                      />
                    </Text>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="In context: outline icon buttons and CopyField">
        <div className="grid gap-8 md:grid-cols-2">
          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="sm">
              Outline icon buttons (@haku/ui Button)
            </Text>
            <Text size="xs" tone="muted">
              Haku&apos;s <Text variant="code">svg-4</Text> sizes icons to 1rem (18px at 112.5%)
              inside <Text variant="code">Button</Text> automatically — zero wrapper needed.
            </Text>
            <div className="flex flex-wrap items-center gap-3">
              {(
                [
                  { label: "Copy", Icon: IconCopy },
                  { label: "Search", Icon: IconSearch },
                  { label: "Refresh", Icon: IconRefresh },
                  { label: "Filter", Icon: IconFilter2 },
                  { label: "Settings", Icon: IconSettings2 },
                  { label: "Toggle sidebar", Icon: IconLayoutSidebar },
                ] as const
              ).map(({ label, Icon }) => (
                <Button key={label} variant="outline" size="icon" aria-label={label}>
                  <Icon stroke={stroke} strokeLinecap={cap} strokeLinejoin={join} aria-hidden />
                </Button>
              ))}
            </div>
            <Text size="xs" tone="muted">
              Inline icon + sentence-case label and destructive action:
            </Text>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm">
                <IconRefresh
                  data-icon="inline-start"
                  stroke={stroke}
                  strokeLinecap={cap}
                  strokeLinejoin={join}
                  aria-hidden
                />
                Refresh
              </Button>
              <Button variant="outline" size="sm">
                <IconFilter2
                  data-icon="inline-start"
                  stroke={stroke}
                  strokeLinecap={cap}
                  strokeLinejoin={join}
                  aria-hidden
                />
                Filter
              </Button>
              <Button variant="outline" size="sm">
                <IconPlus
                  data-icon="inline-start"
                  stroke={stroke}
                  strokeLinecap={cap}
                  strokeLinejoin={join}
                  aria-hidden
                />
                Add domain
              </Button>
              <Button variant="destructive" size="sm">
                <IconTrash
                  data-icon="inline-start"
                  stroke={stroke}
                  strokeLinecap={cap}
                  strokeLinejoin={join}
                  aria-hidden
                />
                Delete
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="sm">
              CopyField (Tabler vs current Remix)
            </Text>
            <Text size="xs" tone="muted">
              Same <Text variant="code">InputGroup</Text> + <Text variant="code">svg-3</Text>{" "}
              (13.5px) buttons. Click the eye and copy buttons to test state changes.
            </Text>
            <TablerCopyField
              label="SMTP host (Tabler)"
              value="smtp.haku.example"
              stroke={stroke}
              cap={cap}
              join={join}
            />
            <TablerCopyField
              label="API key (Tabler, secret)"
              secret
              value="hk_live_9f2c41d0a7b3e8"
              stroke={stroke}
              cap={cap}
              join={join}
            />
            <div className="border-t border-border pt-3">
              <CopyField
                label="API key (stock Remix CopyField for comparison)"
                secret
                value="hk_live_9f2c41d0a7b3e8"
              />
            </div>
          </div>
        </div>
      </Section>

      <Section title="In context: Sidebar navigation">
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="icon"
              aria-label="Toggle sidebar preview"
              aria-expanded={navOpen}
              aria-controls="pack-tabler-sidebar-demo"
              onClick={() => setNavOpen((v) => !v)}
            >
              <IconLayoutSidebar
                stroke={stroke}
                strokeLinecap={cap}
                strokeLinejoin={join}
                aria-hidden
              />
            </Button>
            <Text size="xs" tone="muted">
              Real <Text variant="code">Sidebar</Text> with one active row (click any row to switch;{" "}
              <Text variant="code">SidebarMenuButton</Text> sizes Tabler SVGs to 1rem / 18px).
            </Text>
          </div>
          <div
            id="pack-tabler-sidebar-demo"
            className="relative h-96 transform-gpu overflow-hidden border border-border"
          >
            <Text render={<SidebarProvider className="h-full min-h-0" />} size="sm">
              {navOpen && (
                <Sidebar collapsible="none" className="h-full border-r border-sidebar-border">
                  <SidebarHeader className="p-4">
                    <div className="flex items-center justify-between px-2">
                      <Text variant="label" size="sm" tone="foreground" className="font-bold">
                        haku.
                      </Text>
                      <Text render={<span className="inline-flex items-center" />} tone="muted">
                        <IconSelector
                          size={16}
                          stroke={stroke}
                          strokeLinecap={cap}
                          strokeLinejoin={join}
                          style={{ width: 16, height: 16 }}
                          aria-hidden
                        />
                      </Text>
                    </div>
                  </SidebarHeader>
                  <SidebarContent className="px-2">
                    <SidebarGroup>
                      <SidebarGroupLabel>Instance</SidebarGroupLabel>
                      <SidebarMenu>
                        {SIDEBAR_ITEMS.map((item) => (
                          <SidebarMenuItem key={item.key}>
                            <SidebarMenuButton
                              type="button"
                              isActive={activeNav === item.key}
                              onClick={() => setActiveNav(item.key)}
                            >
                              <item.Icon
                                stroke={stroke}
                                strokeLinecap={cap}
                                strokeLinejoin={join}
                                aria-hidden
                              />
                              <span>{item.label}</span>
                            </SidebarMenuButton>
                            {item.count !== undefined && (
                              <SidebarMenuBadge>{item.count}</SidebarMenuBadge>
                            )}
                          </SidebarMenuItem>
                        ))}
                      </SidebarMenu>
                    </SidebarGroup>
                  </SidebarContent>
                </Sidebar>
              )}
              <SidebarInset className="min-w-0 p-6">
                <div className="flex flex-col gap-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-center gap-4">
                      {currentNav.ascii ? (
                        <Text
                          render={<span className="inline-flex items-center" />}
                          tone="foreground"
                        >
                          <AsciiIcon name={currentNav.ascii} size={56} active />
                        </Text>
                      ) : (
                        <Text
                          render={<span className="inline-flex items-center border border-border p-3" />}
                          tone="foreground"
                        >
                          <currentNav.Icon
                            size={24}
                            stroke={stroke}
                            strokeLinecap={cap}
                            strokeLinejoin={join}
                            style={{ width: 24, height: 24 }}
                            aria-hidden
                          />
                        </Text>
                      )}
                      <div className="flex flex-col gap-1">
                        <Text variant="heading" level={3} size="md">
                          {currentNav.label}
                        </Text>
                        <Text size="xs" tone="muted">
                          {currentNav.summary}
                        </Text>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="icon-sm" aria-label="Search">
                        <IconSearch
                          stroke={stroke}
                          strokeLinecap={cap}
                          strokeLinejoin={join}
                          aria-hidden
                        />
                      </Button>
                      <Button variant="outline" size="icon-sm" aria-label="Refresh">
                        <IconRefresh
                          stroke={stroke}
                          strokeLinecap={cap}
                          strokeLinejoin={join}
                          aria-hidden
                        />
                      </Button>
                    </div>
                  </div>
                  <Text size="xs" tone="muted">
                    Sidebar navigation and toolbar buttons use Tabler Icons; hero/empty states keep
                    coverage-ASCII <Text variant="code">AsciiIcon</Text> where available.
                  </Text>
                </div>
              </SidebarInset>
            </Text>
          </div>
        </div>
      </Section>
    </div>
  );
}
