// PROTOTYPE (#210) round 3, pack Pixelarticons: evaluates `pixelarticons@2.4.2` (MIT free set)
// against every Remix icon used in @haku/ui today, alongside the large coverage-ASCII AsciiIcon,
// pack options, and real @haku/ui components. Throwaway: no tests, no abstractions.
import { useState, type ComponentType, type ReactNode, type SVGProps } from "react";
import {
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
  type RemixiconComponentType,
} from "@remixicon/react";
import {
  BellSharp,
  Check,
  ChevronDown,
  ChevronDown2,
  ChevronLeft,
  ChevronRight,
  ChevronRight2,
  ChevronsVertical,
  ChevronsVertical2,
  ChevronUp,
  Close,
  Copy,
  CopySharp,
  Eye,
  EyeOff,
  Filter,
  FolderSharp,
  Gear,
  GearSolid,
  Globe,
  Grid2x22,
  Grid2x22Sharp,
  HomeSharp,
  Inbox,
  InboxSharp,
  Invert,
  InvertSharp,
  Key,
  Layout,
  LayoutSharp,
  LockSharp,
  Mail,
  MailSharp,
  MoreHorizontal,
  MoreHorizontalSharp,
  MoreVertical,
  MoreVerticalSharp,
  Plus,
  Refresh,
  RefreshSharp,
  RefreshSolid,
  ReloadSharp,
  Search,
  Send,
  ServerSharp,
  SettingsCog,
  SettingsCog2,
  ShieldSharp,
  SlidersHorizontal,
  SpeedFast,
  Trash,
  TrashSharp,
  UserSharp,
} from "pixelarticons/react";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@haku/ui/components/table";
import { Text } from "@haku/ui/components/text";
import { useCopy } from "@haku/ui/hooks/use-copy";
import { AsciiIcon } from "../ascii-icons/ascii-icon";
import type { AsciiIconName } from "../ascii-icons/coverage";

type SvgIcon = ComponentType<SVGProps<SVGSVGElement>>;
type Fit = "exact" | "approx" | "poor";
type CornerStyle = "sharp" | "base";
type RenderMode = "default" | "crispEdges";

type MappingRow = {
  scope: "component" | "playground";
  remixName: string;
  remix: RemixiconComponentType;
  usedIn: string;
  pixelName: string;
  pixel: SvgIcon;
  baseName?: string;
  base?: SvgIcon;
  hasSharp: boolean;
  fit: Fit;
  note: string;
};

/** Every Remix icon used in packages/ui/src/components/ (12) and packages/ui/preview-app/ (12 more). */
const MAPPINGS: MappingRow[] = [
  // Library components (@haku/ui/src/components)
  {
    scope: "component",
    remixName: "RiArrowDownSLine",
    remix: RiArrowDownSLine,
    usedIn: "combobox, select",
    pixelName: "ChevronDown",
    pixel: ChevronDown,
    hasSharp: false,
    fit: "exact",
    note: "Clean stepped outline chevron; ChevronDown2 is a solid triangle.",
  },
  {
    scope: "component",
    remixName: "RiArrowLeftSLine",
    remix: RiArrowLeftSLine,
    usedIn: "pagination",
    pixelName: "ChevronLeft",
    pixel: ChevronLeft,
    hasSharp: false,
    fit: "exact",
    note: "Clean outline chevron; could also be CommitMono text.",
  },
  {
    scope: "component",
    remixName: "RiArrowRightSLine",
    remix: RiArrowRightSLine,
    usedIn: "breadcrumb, dropdown-menu, pagination",
    pixelName: "ChevronRight",
    pixel: ChevronRight,
    hasSharp: false,
    fit: "exact",
    note: "Matches the active sidebar caret metaphor well.",
  },
  {
    scope: "component",
    remixName: "RiArrowUpSLine",
    remix: RiArrowUpSLine,
    usedIn: "select",
    pixelName: "ChevronUp",
    pixel: ChevronUp,
    hasSharp: false,
    fit: "exact",
    note: "Matches ChevronDown.",
  },
  {
    scope: "component",
    remixName: "RiCheckLine",
    remix: RiCheckLine,
    usedIn: "code-block, combobox, command, copy-field, dropdown-menu, select",
    pixelName: "Check",
    pixel: Check,
    hasSharp: false,
    fit: "exact",
    note: "Readable at 16px and 20px; diagonal blocks soften slightly at 16px.",
  },
  {
    scope: "component",
    remixName: "RiCloseLine",
    remix: RiCloseLine,
    usedIn: "combobox, dialog, sheet",
    pixelName: "Close",
    pixel: Close,
    hasSharp: false,
    fit: "exact",
    note: "True diagonal X (note: CrossSharp is a Swiss plus, not close).",
  },
  {
    scope: "component",
    remixName: "RiEyeLine",
    remix: RiEyeLine,
    usedIn: "copy-field",
    pixelName: "Eye",
    pixel: Eye,
    hasSharp: false,
    fit: "exact",
    note: "Clear silhouette, though outer pixel steps soften at 16px.",
  },
  {
    scope: "component",
    remixName: "RiEyeOffLine",
    remix: RiEyeOffLine,
    usedIn: "copy-field",
    pixelName: "EyeOff",
    pixel: EyeOff,
    hasSharp: false,
    fit: "exact",
    note: "Slash + eyelid sits tight on 24×24; busy at 16px.",
  },
  {
    scope: "component",
    remixName: "RiFileCopyLine",
    remix: RiFileCopyLine,
    usedIn: "code-block, copy-field",
    pixelName: "CopySharp",
    pixel: CopySharp,
    baseName: "Copy",
    base: Copy,
    hasSharp: true,
    fit: "exact",
    note: "Square corners on CopySharp fit Haku's --radius: 0 boxes cleanly.",
  },
  {
    scope: "component",
    remixName: "RiMoreLine",
    remix: RiMoreLine,
    usedIn: "breadcrumb",
    pixelName: "MoreHorizontalSharp",
    pixel: MoreHorizontalSharp,
    baseName: "MoreHorizontal",
    base: MoreHorizontal,
    hasSharp: true,
    fit: "poor",
    note: "Poor at 16px: three 6×6 hollow square rings instead of compact dots.",
  },
  {
    scope: "component",
    remixName: "RiSearchLine",
    remix: RiSearchLine,
    usedIn: "command",
    pixelName: "Search",
    pixel: Search,
    hasSharp: false,
    fit: "exact",
    note: "Iconic pixel magnifier; stays legible at 16px.",
  },
  {
    scope: "component",
    remixName: "RiSideBarLine",
    remix: RiSideBarLine,
    usedIn: "sidebar",
    pixelName: "LayoutSharp",
    pixel: LayoutSharp,
    baseName: "Layout",
    base: Layout,
    hasSharp: true,
    fit: "approx",
    note: "Missing dedicated sidebar toggle: LayoutSharp includes a top bar.",
  },
  // Playground & console (@haku/ui/preview-app)
  {
    scope: "playground",
    remixName: "RiAddLine",
    remix: RiAddLine,
    usedIn: "components-gallery, console-demo",
    pixelName: "Plus",
    pixel: Plus,
    hasSharp: false,
    fit: "exact",
    note: "Straight horizontal/vertical bars; crisp even at 16px.",
  },
  {
    scope: "playground",
    remixName: "RiContrast2Line",
    remix: RiContrast2Line,
    usedIn: "main (theme toggle)",
    pixelName: "InvertSharp",
    pixel: InvertSharp,
    baseName: "Invert",
    base: Invert,
    hasSharp: true,
    fit: "exact",
    note: "Half-filled square instead of circle; actually fits Haku better.",
  },
  {
    scope: "playground",
    remixName: "RiDashboardLine",
    remix: RiDashboardLine,
    usedIn: "console-demo",
    pixelName: "Grid2x22Sharp",
    pixel: Grid2x22Sharp,
    baseName: "Grid2x22",
    base: Grid2x22,
    hasSharp: true,
    fit: "approx",
    note: "No dashboard/overview icon in free set; Grid2x22Sharp or SpeedFast are stand-ins.",
  },
  {
    scope: "playground",
    remixName: "RiDeleteBinLine",
    remix: RiDeleteBinLine,
    usedIn: "components-gallery, console-demo",
    pixelName: "TrashSharp",
    pixel: TrashSharp,
    baseName: "Trash",
    base: Trash,
    hasSharp: true,
    fit: "exact",
    note: "Use TrashSharp (Delete in this pack is a backspace key).",
  },
  {
    scope: "playground",
    remixName: "RiExpandUpDownLine",
    remix: RiExpandUpDownLine,
    usedIn: "console-demo",
    pixelName: "ChevronsVertical",
    pixel: ChevronsVertical,
    hasSharp: false,
    fit: "exact",
    note: "Clean up/down switcher chevrons.",
  },
  {
    scope: "playground",
    remixName: "RiFilter3Line",
    remix: RiFilter3Line,
    usedIn: "console-demo",
    pixelName: "Filter",
    pixel: Filter,
    hasSharp: false,
    fit: "approx",
    note: "Funnel icon (or SlidersHorizontal); no 3-bar descending filter.",
  },
  {
    scope: "playground",
    remixName: "RiGlobalLine",
    remix: RiGlobalLine,
    usedIn: "components-gallery, console-demo",
    pixelName: "Globe",
    pixel: Globe,
    hasSharp: false,
    fit: "exact",
    note: "Dense meridian pixels soften noticeably at 16px; sharper at 20px.",
  },
  {
    scope: "playground",
    remixName: "RiInboxLine",
    remix: RiInboxLine,
    usedIn: "console-demo",
    pixelName: "InboxSharp",
    pixel: InboxSharp,
    baseName: "Inbox",
    base: Inbox,
    hasSharp: true,
    fit: "exact",
    note: "Square-corner tray reads clearly at both 16px and 20px.",
  },
  {
    scope: "playground",
    remixName: "RiMailLine",
    remix: RiMailLine,
    usedIn: "components-gallery, console-demo",
    pixelName: "MailSharp",
    pixel: MailSharp,
    baseName: "Mail",
    base: Mail,
    hasSharp: true,
    fit: "exact",
    note: "Strong envelope silhouette with square outer corners.",
  },
  {
    scope: "playground",
    remixName: "RiMore2Line",
    remix: RiMore2Line,
    usedIn: "components-gallery",
    pixelName: "MoreVerticalSharp",
    pixel: MoreVerticalSharp,
    baseName: "MoreVertical",
    base: MoreVertical,
    hasSharp: true,
    fit: "poor",
    note: "Poor at 16px: same oversized hollow rings as MoreHorizontalSharp.",
  },
  {
    scope: "playground",
    remixName: "RiRefreshLine",
    remix: RiRefreshLine,
    usedIn: "components-gallery, console-demo",
    pixelName: "RefreshSharp",
    pixel: RefreshSharp,
    baseName: "Refresh",
    base: Refresh,
    hasSharp: true,
    fit: "exact",
    note: "Sharp 90-degree loop arrows (ReloadSharp is an alternative).",
  },
  {
    scope: "playground",
    remixName: "RiSettings3Line",
    remix: RiSettings3Line,
    usedIn: "components-gallery, console-demo",
    pixelName: "SettingsCog",
    pixel: SettingsCog,
    hasSharp: false,
    fit: "exact",
    note: "Detailed cog teeth fill the 24×24 grid tightly; slightly muddy at 16px.",
  },
];

/** Icons present in both coverage-ASCII (../ascii-icons) and Pixelarticons. */
const ASCII_PAIRS: {
  ascii: AsciiIconName;
  label: string;
  pixelName: string;
  pixel: SvgIcon;
  inCurrentUi: boolean;
}[] = [
  { ascii: "mail", label: "Mail", pixelName: "MailSharp", pixel: MailSharp, inCurrentUi: true },
  { ascii: "inbox", label: "Inbox", pixelName: "InboxSharp", pixel: InboxSharp, inCurrentUi: true },
  { ascii: "search", label: "Search", pixelName: "Search", pixel: Search, inCurrentUi: true },
  { ascii: "globe", label: "Globe", pixelName: "Globe", pixel: Globe, inCurrentUi: true },
  { ascii: "trash", label: "Delete", pixelName: "TrashSharp", pixel: TrashSharp, inCurrentUi: true },
  {
    ascii: "settings",
    label: "Settings",
    pixelName: "SettingsCog",
    pixel: SettingsCog,
    inCurrentUi: true,
  },
  { ascii: "check", label: "Check", pixelName: "Check", pixel: Check, inCurrentUi: true },
  { ascii: "close", label: "Close", pixelName: "Close", pixel: Close, inCurrentUi: true },
  {
    ascii: "more",
    label: "More",
    pixelName: "MoreHorizontalSharp",
    pixel: MoreHorizontalSharp,
    inCurrentUi: true,
  },
  { ascii: "home", label: "Home", pixelName: "HomeSharp", pixel: HomeSharp, inCurrentUi: false },
  { ascii: "send", label: "Send", pixelName: "Send", pixel: Send, inCurrentUi: false },
  {
    ascii: "server",
    label: "Server",
    pixelName: "ServerSharp",
    pixel: ServerSharp,
    inCurrentUi: false,
  },
  {
    ascii: "shield",
    label: "Shield",
    pixelName: "ShieldSharp",
    pixel: ShieldSharp,
    inCurrentUi: false,
  },
  { ascii: "key", label: "Key", pixelName: "Key", pixel: Key, inCurrentUi: false },
  { ascii: "lock", label: "Lock", pixelName: "LockSharp", pixel: LockSharp, inCurrentUi: false },
  {
    ascii: "folder",
    label: "Folder",
    pixelName: "FolderSharp",
    pixel: FolderSharp,
    inCurrentUi: false,
  },
  { ascii: "bell", label: "Bell", pixelName: "BellSharp", pixel: BellSharp, inCurrentUi: false },
  { ascii: "user", label: "User", pixelName: "UserSharp", pixel: UserSharp, inCurrentUi: false },
];

const SHARP_COMPARISONS: { label: string; baseName: string; base: SvgIcon; sharpName: string; sharp: SvgIcon }[] = [
  { label: "Copy", baseName: "Copy", base: Copy, sharpName: "CopySharp", sharp: CopySharp },
  { label: "Mail", baseName: "Mail", base: Mail, sharpName: "MailSharp", sharp: MailSharp },
  { label: "Inbox", baseName: "Inbox", base: Inbox, sharpName: "InboxSharp", sharp: InboxSharp },
  { label: "Trash", baseName: "Trash", base: Trash, sharpName: "TrashSharp", sharp: TrashSharp },
  { label: "Refresh", baseName: "Refresh", base: Refresh, sharpName: "RefreshSharp", sharp: RefreshSharp },
  { label: "Layout", baseName: "Layout", base: Layout, sharpName: "LayoutSharp", sharp: LayoutSharp },
  { label: "Invert", baseName: "Invert", base: Invert, sharpName: "InvertSharp", sharp: InvertSharp },
  {
    label: "More",
    baseName: "MoreHorizontal",
    base: MoreHorizontal,
    sharpName: "MoreHorizontalSharp",
    sharp: MoreHorizontalSharp,
  },
];

const NAV_ITEMS: { key: string; label: string; icon: SvgIcon; count?: number }[] = [
  { key: "inbox", label: "Inbox", icon: InboxSharp, count: 38 },
  { key: "mail", label: "Mail accounts", icon: MailSharp, count: 12 },
  { key: "domains", label: "Domains", icon: Globe, count: 4 },
  { key: "search", label: "Search", icon: Search },
  { key: "filters", label: "Filters", icon: Filter, count: 2 },
  { key: "settings", label: "Settings", icon: SettingsCog },
];

/** Exact CSS pixel box: avoids rem scaling at Haku's 112.5% (18px) root font size. */
function PxIcon({
  icon: Icon,
  px,
  rendering = "default",
}: {
  icon: SvgIcon;
  px: number;
  rendering?: RenderMode;
}) {
  return (
    <Icon
      width={px}
      height={px}
      aria-hidden="true"
      shapeRendering={rendering === "crispEdges" ? "crispEdges" : undefined}
      style={{ width: px, height: px, flexShrink: 0 }}
    />
  );
}

function Ink({
  children,
  tone = "foreground",
}: {
  children: ReactNode;
  tone?: "foreground" | "muted";
}) {
  return (
    <Text render={<span className="inline-flex items-center justify-center" />} tone={tone}>
      {children}
    </Text>
  );
}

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

function FitBadge({ fit }: { fit: Fit }) {
  if (fit === "poor") {
    return <Badge variant="destructive">Poor match</Badge>;
  }
  if (fit === "approx") {
    return (
      <Badge variant="outline">
        <Text render={<span />} size="xs" tone="warning">
          Approximate
        </Text>
      </Badge>
    );
  }
  return (
    <Badge variant="secondary">
      <Text render={<span />} size="xs" tone="muted">
        Exact
      </Text>
    </Badge>
  );
}

/** Real @haku/ui InputGroup structure with Pixelarticons inside, mirroring CopyField. */
function PixelCopyField({
  label,
  value,
  secret = false,
  px,
  rendering,
}: {
  label: string;
  value: string;
  secret?: boolean;
  px: number;
  rendering: RenderMode;
}) {
  const [revealed, setRevealed] = useState(false);
  const { copied, copy } = useCopy();
  const masked = secret && !revealed;
  const noun = label.toLowerCase();

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label>{label}</Label>
      <InputGroup>
        <InputGroupInput
          readOnly
          aria-label={label}
          value={masked ? "•".repeat(Math.min(value.length, 32)) : value}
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
              <PxIcon icon={revealed ? EyeOff : Eye} px={px} rendering={rendering} />
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            <PxIcon icon={copied ? Check : CopySharp} px={px} rendering={rendering} />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

function PixelSidebarDemo({ px, rendering }: { px: number; rendering: RenderMode }) {
  const [active, setActive] = useState("inbox");

  return (
    <div className="relative h-96 transform-gpu overflow-hidden border border-border">
      <Text render={<SidebarProvider className="h-full min-h-0" />} size="sm">
        <Sidebar className="absolute! h-full!">
          <SidebarHeader className="flex-row items-center justify-between p-4">
            <Text render={<span className="px-2 font-bold" />} size="sm">
              haku.
            </Text>
            <Button variant="outline" size="icon-xs" aria-label="Toggle sidebar">
              <PxIcon icon={LayoutSharp} px={px} rendering={rendering} />
            </Button>
          </SidebarHeader>
          <SidebarContent className="px-2">
            <SidebarGroup>
              <SidebarGroupLabel>Instance</SidebarGroupLabel>
              <SidebarMenu>
                {NAV_ITEMS.map((item) => (
                  <SidebarMenuItem key={item.key}>
                    <SidebarMenuButton
                      isActive={active === item.key}
                      onClick={() => setActive(item.key)}
                    >
                      <PxIcon icon={item.icon} px={px} rendering={rendering} />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                    {item.count !== undefined && <SidebarMenuBadge>{item.count}</SidebarMenuBadge>}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <SidebarInset className="min-w-0 p-6">
          <div className="flex flex-col gap-3">
            <Text variant="kicker" level={3} size="xs">
              Active row: {active}
            </Text>
            <Text variant="muted" size="xs">
              Icons inherit currentColor from SidebarMenuButton: muted at rest, foreground on hover
              and active alongside the › caret. Currently sized to exact {px}px (native sidebar
              default is 1rem = 18px at 112.5% root font size).
            </Text>
          </div>
        </SidebarInset>
      </Text>
    </div>
  );
}

export function VariantPackPixel() {
  const [corner, setCorner] = useState<CornerStyle>("sharp");
  const [rendering, setRendering] = useState<RenderMode>("default");
  const [contextPx, setContextPx] = useState<16 | 20>(16);

  const componentRows = MAPPINGS.filter((r) => r.scope === "component");
  const playgroundRows = MAPPINGS.filter((r) => r.scope === "playground");

  const pickIcon = (row: MappingRow): { icon: SvgIcon; name: string } =>
    corner === "base" && row.base && row.baseName
      ? { icon: row.base, name: row.baseName }
      : { icon: row.pixel, name: row.pixelName };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 bg-background px-4 py-8 md:px-10">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Pixelarticons</PageHeaderTitle>
            <PageHeaderDescription>
              Round 3 candidate pack for #210: pixelarticons@2.4.2 (pixelarticons/react), strict
              24×24 pixel-grid SVG fills evaluated against @haku/ui.
            </PageHeaderDescription>
          </div>
        </PageHeaderRow>
      </PageHeader>

      {/* 5. Top summary note */}
      <Section title="Pack assessment">
        <div className="grid gap-4 border border-border bg-card p-4 md:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-1">
            <Text variant="kicker" level={3} size="xs">
              Licence & icon count
            </Text>
            <Text size="xs">
              MIT for the free npm set: 1,036 React components (~638 base concepts + 332 Sharp + 53
              Solid + 13 Glyph). The full 5,497-icon catalogue requires a paid Gumroad licence, so
              open-source Haku is capped at the 1,036 free set.
            </Text>
          </div>

          <div className="flex flex-col gap-1">
            <Text variant="kicker" level={3} size="xs">
              Coverage gaps
            </Text>
            <Text size="xs">
              10/12 @haku/ui component icons map directly (19/24 including console/playground). Gaps:
              no dedicated sidebar toggle (LayoutSharp adds a top bar), no dashboard gauge-grid
              (Grid2x22Sharp stand-in), no 3-bar filter, and MoreHorizontal/Vertical draw heavy
              hollow rings.
            </Text>
          </div>

          <div className="flex flex-col gap-1">
            <Text variant="kicker" level={3} size="xs">
              Sharpness at 16px
            </Text>
            <Text size="xs">
              Built for multiples of 24px (24, 48). At 16px (2/3×), fractional scaling softens edges
              under default anti-aliasing or makes uneven 1px/2px bars under crispEdges. Simple
              shapes (Plus, MailSharp, CopySharp) hold up; dense icons (EyeOff, Globe, SettingsCog)
              get soft. Noticeably cleaner at 20px.
            </Text>
          </div>

          <div className="flex flex-col gap-1">
            <Text variant="kicker" level={3} size="xs">
              Tree-shaking & imports
            </Text>
            <Text size="xs">
              ESM barrel (<Text variant="code">pixelarticons/react</Text>) or per-icon subpaths (
              <Text variant="code">pixelarticons/react/MailSharp.js</Text>). Note{" "}
              <Text variant="code">package.json</Text> omits{" "}
              <Text variant="code">"sideEffects": false</Text>, so subpath imports avoid dev-mode
              loading of all 1,036 files. Pure <Text variant="code">SVGProps</Text> with{" "}
              <Text variant="code">fill="currentColor"</Text>.
            </Text>
          </div>

          <div className="flex flex-col gap-1 md:col-span-2">
            <Text variant="kicker" level={3} size="xs">
              Verdict for Haku
            </Text>
            <Text size="xs">
              <Text render={<span className="font-medium" />} size="xs">
                Conditional maybe (stylistic match, practical friction).
              </Text>{" "}
              Pixelarticons pairs naturally with Haku&apos;s dithered Skeleton/BarChart, square
              corners (*Sharp), and large AsciiIcon art — it feels genuinely native to the brand.
              But the 24×24 grid fights 16px inline controls, the ~638-concept MIT ceiling leaves
              gaps (sidebar toggle, crisp ellipsis, future email/DNS icons), and Pro is off-limits
              for OSS. Best if Haku renders UI icons at 18–20px+ and replaces glyph icons (›, ×, +,
              …, ✓) with CommitMono text; otherwise a crisp stroke pack (Lucide/Tabler) is safer for
              dense 16px chrome.
            </Text>
          </div>
        </div>
      </Section>

      {/* 1. Remix -> Pixelarticons mapping table */}
      <Section title="Current Remix icons mapped to Pixelarticons">
        <div className="flex flex-wrap items-center justify-between gap-4 border border-border bg-card px-4 py-3">
          <Text variant="muted" size="xs">
            Every icon is rendered in exact CSS px (16px, 20px, and native 24px), bypassing the
            112.5% (18px) root rem scale.
          </Text>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Text variant="muted" size="xs">
                Corners:
              </Text>
              <SegmentedControl
                aria-label="Corner variant"
                value={corner}
                onValueChange={(v) => setCorner(v as CornerStyle)}
                options={[
                  { value: "sharp", label: "Sharp (rec.)" },
                  { value: "base", label: "Base" },
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <Text variant="muted" size="xs">
                Rendering:
              </Text>
              <SegmentedControl
                aria-label="SVG shape rendering"
                value={rendering}
                onValueChange={(v) => setRendering(v as RenderMode)}
                options={[
                  { value: "default", label: "Default (rec.)" },
                  { value: "crispEdges", label: "crispEdges" },
                ]}
              />
            </div>
          </div>
        </div>

        {(
          [
            { heading: "@haku/ui library components (packages/ui/src/components — 12 icons)", rows: componentRows },
            { heading: "Console & playground (packages/ui/preview-app — 12 additional icons)", rows: playgroundRows },
          ] as const
        ).map((group) => (
          <div key={group.heading} className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="xs" tone="muted">
              {group.heading}
            </Text>
            <div className="border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Remix icon</TableHead>
                    <TableHead>Pixelarticons</TableHead>
                    <TableHead className="text-center">16px</TableHead>
                    <TableHead className="text-center">20px</TableHead>
                    <TableHead className="text-center">24px</TableHead>
                    <TableHead>Fit & notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {group.rows.map((row) => {
                    const chosen = pickIcon(row);
                    const RemixIcon = row.remix;
                    return (
                      <TableRow key={row.remixName}>
                        <TableCell className="whitespace-normal">
                          <div className="flex items-center gap-3">
                            <Ink tone="muted">
                              <RemixIcon
                                size={16}
                                aria-hidden="true"
                                style={{ width: 16, height: 16, flexShrink: 0 }}
                              />
                            </Ink>
                            <div className="flex flex-col">
                              <Text variant="code" size="xs">
                                {row.remixName}
                              </Text>
                              <Text variant="muted" size="xs">
                                {row.usedIn}
                              </Text>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Text variant="code" size="xs">
                              {chosen.name}
                            </Text>
                            {!row.hasSharp && (
                              <Text variant="muted" size="xs">
                                (base only)
                              </Text>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          <div className="inline-flex items-center justify-center border border-border/60 p-1">
                            <Ink>
                              <PxIcon icon={chosen.icon} px={16} rendering={rendering} />
                            </Ink>
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          <div className="inline-flex items-center justify-center border border-border/60 p-1">
                            <Ink>
                              <PxIcon icon={chosen.icon} px={20} rendering={rendering} />
                            </Ink>
                          </div>
                        </TableCell>
                        <TableCell className="text-center">
                          <div className="inline-flex items-center justify-center border border-border/60 p-1">
                            <Ink tone="muted">
                              <PxIcon icon={chosen.icon} px={24} rendering={rendering} />
                            </Ink>
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <div className="flex flex-wrap items-center gap-2">
                            <FitBadge fit={row.fit} />
                            <Text variant="muted" size="xs">
                              {row.note}
                            </Text>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </div>
        ))}
      </Section>

      {/* 2. Next to large coverage-ASCII AsciiIcon */}
      <Section title="Next to large coverage-ASCII (AsciiIcon): family check">
        <Text variant="muted" size="xs">
          Every icon that exists in both <Text variant="code">preview-app/ascii-icons</Text> (shown
          at 64px, hover to trigger motion) and Pixelarticons (16px, 20px, and native 24px). Both
          draw on discrete grids in currentColor, so they share a low-resolution digital grammar.
        </Text>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ASCII_PAIRS.map((pair) => (
            <div
              key={pair.ascii}
              className="flex items-center justify-between gap-4 border border-border bg-card p-3"
            >
              <div className="flex items-center gap-3">
                <Ink>
                  <AsciiIcon name={pair.ascii} size={64} />
                </Ink>
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <Text size="xs">{pair.label}</Text>
                    {pair.inCurrentUi && (
                      <Text variant="muted" size="xs">
                        in UI
                      </Text>
                    )}
                  </div>
                  <Text variant="code" size="xs" tone="muted">
                    {pair.pixelName}
                  </Text>
                </div>
              </div>
              <div className="flex items-end gap-2">
                <div className="flex flex-col items-center gap-1">
                  <Ink>
                    <PxIcon icon={pair.pixel} px={16} rendering={rendering} />
                  </Ink>
                  <Text variant="muted" size="xs">
                    16
                  </Text>
                </div>
                <div className="flex flex-col items-center gap-1">
                  <Ink>
                    <PxIcon icon={pair.pixel} px={20} rendering={rendering} />
                  </Ink>
                  <Text variant="muted" size="xs">
                    20
                  </Text>
                </div>
                <div className="flex flex-col items-center gap-1">
                  <Ink tone="muted">
                    <PxIcon icon={pair.pixel} px={24} rendering={rendering} />
                  </Ink>
                  <Text variant="muted" size="xs">
                    24
                  </Text>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* 4. Pack options for Haku's look */}
      <Section title="Pack options & recommended configuration for Haku">
        <div className="grid gap-4 lg:grid-cols-2">
          {/* No stroke/weight/linecap note + Sharp vs Base */}
          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <div className="flex flex-col gap-1">
              <Text variant="heading" level={3} size="sm">
                No strokeWidth, weight, or linecap props
              </Text>
              <Text variant="muted" size="xs">
                Unlike Lucide, Tabler, or Phosphor, Pixelarticons renders pure{" "}
                <Text variant="code">&lt;path fill="currentColor"&gt;</Text> blocks on a fixed 24×24
                grid (mostly 2px strokes). There is no stroke width, weight, or linecap control. The
                two real levers are <Text variant="code">*Sharp</Text> variants and SVG{" "}
                <Text variant="code">shape-rendering</Text>.
              </Text>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <Text variant="kicker" level={4} size="xs">
                  Corner variant: Sharp vs Base
                </Text>
                <Badge variant="default">Recommended: Sharp</Badge>
              </div>
              <Text variant="muted" size="xs">
                332 of 638 base icons include a <Text variant="code">*Sharp</Text> sibling with
                square 90° outer corners instead of notched pixel-rounded corners. Use Sharp
                wherever it exists to match Haku&apos;s <Text variant="code">--radius: 0</Text>;
                Solid (53) and Glyph (13) are too sparse for a consistent active weight.
              </Text>
              <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
                {SHARP_COMPARISONS.map((c) => (
                  <div
                    key={c.label}
                    className="flex flex-col gap-2 border border-border bg-background p-2"
                  >
                    <Text variant="muted" size="xs">
                      {c.label}
                    </Text>
                    <div className="flex items-center justify-around py-1">
                      <div className="flex flex-col items-center gap-1">
                        <Ink tone="muted">
                          <PxIcon icon={c.base} px={20} />
                        </Ink>
                        <Text variant="muted" size="xs">
                          base
                        </Text>
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <Ink>
                          <PxIcon icon={c.sharp} px={20} />
                        </Ink>
                        <Text size="xs">sharp</Text>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* shape-rendering & sub-variants */}
          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <Text variant="kicker" level={4} size="xs">
                  Pixel rendering at 16px vs 20px vs 24px
                </Text>
                <Badge variant="default">Recommended: default at 16–20px</Badge>
              </div>
              <Text variant="muted" size="xs">
                At 24px (1:1 grid), both modes are identical and razor-sharp. At 16px (0.67×),{" "}
                <Text variant="code">crispEdges</Text> snaps 2px blocks into uneven 1px/2px stripes
                (notice the broken lines on EyeOff, Globe, and SettingsCog). Default anti-aliasing
                is softer but keeps proportions balanced.
              </Text>
              <div className="grid gap-2 pt-1">
                {(["default", "crispEdges"] as const).map((mode) => (
                  <div
                    key={mode}
                    className="flex flex-wrap items-center justify-between gap-3 border border-border bg-background px-3 py-2"
                  >
                    <Text variant="code" size="xs">
                      {mode}
                    </Text>
                    <div className="flex items-center gap-4">
                      {([16, 20, 24] as const).map((sz) => (
                        <div key={sz} className="flex items-center gap-2">
                          <Text variant="muted" size="xs">
                            {sz}
                          </Text>
                          <Ink>
                            <PxIcon icon={CopySharp} px={sz} rendering={mode} />
                          </Ink>
                          <Ink>
                            <PxIcon icon={EyeOff} px={sz} rendering={mode} />
                          </Ink>
                          <Ink>
                            <PxIcon icon={Globe} px={sz} rendering={mode} />
                          </Ink>
                          <Ink>
                            <PxIcon icon={SettingsCog} px={sz} rendering={mode} />
                          </Ink>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <Text variant="kicker" level={4} size="xs">
                Sibling choices inside the pack (20px)
              </Text>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex items-center justify-between border border-border bg-background px-3 py-2">
                  <Text variant="muted" size="xs">
                    Chevrons (rec: outline)
                  </Text>
                  <div className="flex items-center gap-3">
                    <Ink>
                      <PxIcon icon={ChevronRight} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={ChevronRight2} px={20} />
                    </Ink>
                    <Ink>
                      <PxIcon icon={ChevronsVertical} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={ChevronsVertical2} px={20} />
                    </Ink>
                  </div>
                </div>
                <div className="flex items-center justify-between border border-border bg-background px-3 py-2">
                  <Text variant="muted" size="xs">
                    Settings (rec: SettingsCog)
                  </Text>
                  <div className="flex items-center gap-3">
                    <Ink>
                      <PxIcon icon={SettingsCog} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={SettingsCog2} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={Gear} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={GearSolid} px={20} />
                    </Ink>
                  </div>
                </div>
                <div className="flex items-center justify-between border border-border bg-background px-3 py-2">
                  <Text variant="muted" size="xs">
                    Refresh (rec: RefreshSharp)
                  </Text>
                  <div className="flex items-center gap-3">
                    <Ink>
                      <PxIcon icon={RefreshSharp} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={ReloadSharp} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={RefreshSolid} px={20} />
                    </Ink>
                  </div>
                </div>
                <div className="flex items-center justify-between border border-border bg-background px-3 py-2">
                  <Text variant="muted" size="xs">
                    Filter / Dashboard alts
                  </Text>
                  <div className="flex items-center gap-3">
                    <Ink>
                      <PxIcon icon={Filter} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={SlidersHorizontal} px={20} />
                    </Ink>
                    <Ink>
                      <PxIcon icon={Grid2x22Sharp} px={20} />
                    </Ink>
                    <Ink tone="muted">
                      <PxIcon icon={SpeedFast} px={20} />
                    </Ink>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Section>

      {/* 3. In context with real @haku/ui components */}
      <Section title="In context with real @haku/ui components">
        <div className="flex flex-wrap items-center justify-between gap-4 border border-border bg-card px-4 py-3">
          <Text variant="muted" size="xs">
            Inspect Pixelarticons inside Haku&apos;s bracketed outline buttons, CopyField, and
            Sidebar (switch themes top-right to verify light and dark currentColor).
          </Text>
          <div className="flex items-center gap-2">
            <Text variant="muted" size="xs">
              Context icon size:
            </Text>
            <SegmentedControl
              aria-label="In-context icon size"
              value={String(contextPx)}
              onValueChange={(v) => setContextPx(Number(v) as 16 | 20)}
              options={[
                { value: "16", label: "16px" },
                { value: "20", label: "20px" },
              ]}
            />
          </div>
        </div>

        {/* Outline icon button */}
        <div className="flex flex-col gap-3 border border-border bg-card p-4">
          <Text variant="heading" level={3} size="xs" tone="muted">
            Outline icon buttons (Button variant="outline")
          </Text>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="flex flex-col gap-3">
              <Text variant="muted" size="xs">
                Remix today (1rem = 18px via svg-4)
              </Text>
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" size="icon" aria-label="Copy">
                  <RiFileCopyLine />
                </Button>
                <Button variant="outline" size="icon" aria-label="Search">
                  <RiSearchLine />
                </Button>
                <Button variant="outline" size="icon" aria-label="Refresh">
                  <RiRefreshLine />
                </Button>
                <Button variant="outline" size="icon" aria-label="Show">
                  <RiEyeLine />
                </Button>
                <Button variant="outline" size="icon" aria-label="Delete">
                  <RiDeleteBinLine />
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <Text variant="muted" size="xs">
                Pixelarticons Sharp ({contextPx}px exact)
              </Text>
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="outline" size="icon" aria-label="Copy">
                  <PxIcon icon={CopySharp} px={contextPx} rendering={rendering} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Search">
                  <PxIcon icon={Search} px={contextPx} rendering={rendering} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Refresh">
                  <PxIcon icon={RefreshSharp} px={contextPx} rendering={rendering} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Show">
                  <PxIcon icon={Eye} px={contextPx} rendering={rendering} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Delete">
                  <PxIcon icon={TrashSharp} px={contextPx} rendering={rendering} />
                </Button>
                <Button variant="outline" size="sm">
                  <PxIcon icon={Plus} px={contextPx} rendering={rendering} />
                  Add domain
                </Button>
                <Button variant="outline">
                  <PxIcon icon={MailSharp} px={contextPx} rendering={rendering} />
                  New mailbox
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* CopyField */}
        <div className="flex flex-col gap-3 border border-border bg-card p-4">
          <Text variant="heading" level={3} size="xs" tone="muted">
            CopyField (real Remix component vs same InputGroup with Pixelarticons)
          </Text>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              <Text variant="muted" size="xs">
                Real CopyField (Remix today)
              </Text>
              <CopyField label="SMTP host" value="smtp.mail.haku.example" />
              <CopyField label="API key" value="hk_live_9f2c41d0a7b3e812" secret />
            </div>
            <div className="flex flex-col gap-4">
              <Text variant="muted" size="xs">
                Pixelarticons Sharp ({contextPx}px — click copy or eye)
              </Text>
              <PixelCopyField
                label="SMTP host"
                value="smtp.mail.haku.example"
                px={contextPx}
                rendering={rendering}
              />
              <PixelCopyField
                label="API key"
                value="hk_live_9f2c41d0a7b3e812"
                secret
                px={contextPx}
                rendering={rendering}
              />
            </div>
          </div>
        </div>

        {/* Sidebar */}
        <div className="flex flex-col gap-3 border border-border bg-card p-4">
          <Text variant="heading" level={3} size="xs" tone="muted">
            Sidebar nav with one active row (click rows to switch active state)
          </Text>
          <PixelSidebarDemo px={contextPx} rendering={rendering} />
        </div>
      </Section>
    </div>
  );
}
