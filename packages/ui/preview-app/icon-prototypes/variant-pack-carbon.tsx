// PROTOTYPE (#210) round 3, candidate pack: Carbon (@carbon/icons-react v11.93.0, Apache-2.0).
// Throwaway evaluation page: no tests, no abstractions.
import { useState, type ReactNode } from "react";
import {
  Add,
  AddLarge,
  Checkmark,
  CheckmarkFilled,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronSort,
  ChevronUp,
  Close,
  CloseLarge,
  Contrast,
  Copy,
  Dashboard,
  Email,
  Filter,
  FilterFilled,
  Grid,
  MessageQueue,
  OpenPanelFilledLeft,
  OpenPanelLeft,
  OverflowMenuHorizontal,
  OverflowMenuVertical,
  Renew,
  Restart,
  Search,
  Settings,
  TrashCan,
  View,
  ViewOff,
  Wikis,
  type CarbonIconType,
} from "@carbon/icons-react";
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

type ArtboardMode = "optical" | "scaled32";
type ProportionMode = "large" | "compact";
type MatchQuality = "exact" | "minor" | "weak";
type CornerKind = "square" | "rounded-outer" | "curved";

type MappingRow = {
  scope: "src" | "preview";
  remixName: string;
  remixIcon: RemixiconComponentType;
  usedIn: string;
  carbonName: string;
  carbonIcon: CarbonIconType;
  /** Compact variant where Carbon ships a smaller default (Add, Close). */
  compactName?: string;
  compactIcon?: CarbonIconType;
  /** Whether the component swaps to a dedicated 16×16 (or 20×20) SVG artboard via `size`. */
  optical16?: boolean;
  optical20?: boolean;
  corners: CornerKind;
  cornerDetail: string;
  quality: MatchQuality;
  note: string;
  ascii?: AsciiIconName;
};

const MAPPINGS: MappingRow[] = [
  // packages/ui/src/components/* (12 icons shipped in @haku/ui today)
  {
    scope: "src",
    remixName: "RiArrowDownSLine",
    remixIcon: RiArrowDownSLine,
    usedIn: "combobox, select",
    carbonName: "ChevronDown",
    carbonIcon: ChevronDown,
    optical16: true,
    corners: "square",
    cornerDetail: "0px — pure mitered polyline, butt caps",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path at size={16}.",
  },
  {
    scope: "src",
    remixName: "RiArrowLeftSLine",
    remixIcon: RiArrowLeftSLine,
    usedIn: "pagination",
    carbonName: "ChevronLeft",
    carbonIcon: ChevronLeft,
    optical16: true,
    corners: "square",
    cornerDetail: "0px — pure mitered polyline, butt caps",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path at size={16}.",
  },
  {
    scope: "src",
    remixName: "RiArrowRightSLine",
    remixIcon: RiArrowRightSLine,
    usedIn: "breadcrumb, dropdown-menu, pagination",
    carbonName: "ChevronRight",
    carbonIcon: ChevronRight,
    optical16: true,
    corners: "square",
    cornerDetail: "0px — pure mitered polyline, butt caps",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path pairs cleanly with ›.",
  },
  {
    scope: "src",
    remixName: "RiArrowUpSLine",
    remixIcon: RiArrowUpSLine,
    usedIn: "select",
    carbonName: "ChevronUp",
    carbonIcon: ChevronUp,
    optical16: true,
    corners: "square",
    cornerDetail: "0px — pure mitered polyline, butt caps",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path at size={16}.",
  },
  {
    scope: "src",
    remixName: "RiCheckLine",
    remixIcon: RiCheckLine,
    usedIn: "code-block, combobox, command, copy-field, dropdown-menu, select",
    carbonName: "Checkmark",
    carbonIcon: Checkmark,
    optical20: true,
    corners: "square",
    cornerDetail: "0px — straight-line polygon, sharp vertex",
    quality: "exact",
    note: "Exact match; optical path triggers at size={20}/24 (uses 32×32 at 16).",
    ascii: "check",
  },
  {
    scope: "src",
    remixName: "RiCloseLine",
    remixIcon: RiCloseLine,
    usedIn: "combobox, dialog, sheet",
    carbonName: "CloseLarge",
    carbonIcon: CloseLarge,
    compactName: "Close",
    compactIcon: Close,
    corners: "square",
    cornerDetail: "0px — square-ended X, zero arcs",
    quality: "exact",
    note: "Use CloseLarge (spans 6..26); stock Close spans 8..24 and reads tiny.",
    ascii: "close",
  },
  {
    scope: "src",
    remixName: "RiEyeLine",
    remixIcon: RiEyeLine,
    usedIn: "copy-field",
    carbonName: "View",
    carbonIcon: View,
    optical16: true,
    corners: "curved",
    cornerDetail: "Naturally curved eye + pupil (r=1 tip arc at 32px)",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path keeps pupil crisp.",
  },
  {
    scope: "src",
    remixName: "RiEyeOffLine",
    remixIcon: RiEyeOffLine,
    usedIn: "copy-field",
    carbonName: "ViewOff",
    carbonIcon: ViewOff,
    optical16: true,
    corners: "curved",
    cornerDetail: "Curved eye with 100% square-ended diagonal slash",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path avoids smudging the slash.",
  },
  {
    scope: "src",
    remixName: "RiFileCopyLine",
    remixIcon: RiFileCopyLine,
    usedIn: "copy-field, code-block",
    carbonName: "Copy",
    carbonIcon: Copy,
    corners: "rounded-outer",
    cornerDetail: "a2,2 on 5 outer corners (1.0px @ 16px, 1.25px @ 20px); 0px inner",
    quality: "exact",
    note: "Exact match; sharp 90° inner sheet cutout offsets the 2px outer arcs.",
  },
  {
    scope: "src",
    remixName: "RiMoreLine",
    remixIcon: RiMoreLine,
    usedIn: "breadcrumb",
    carbonName: "OverflowMenuHorizontal",
    carbonIcon: OverflowMenuHorizontal,
    corners: "curved",
    cornerDetail: "Three circular dots (r=2 on 32px grid)",
    quality: "exact",
    note: "Exact match; evenly spaced 2px diameter dots at 16px.",
    ascii: "more",
  },
  {
    scope: "src",
    remixName: "RiSearchLine",
    remixIcon: RiSearchLine,
    usedIn: "command",
    carbonName: "Search",
    carbonIcon: Search,
    optical16: true,
    corners: "curved",
    cornerDetail: "Circular lens + 100% square-ended handle",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path reads razor sharp.",
    ascii: "search",
  },
  {
    scope: "src",
    remixName: "RiSideBarLine",
    remixIcon: RiSideBarLine,
    usedIn: "sidebar",
    carbonName: "OpenPanelLeft",
    carbonIcon: OpenPanelLeft,
    corners: "rounded-outer",
    cornerDetail: "A2,2 on 4 outer frame corners (1.0px @ 16px, 1.25px @ 20px); 0px inner",
    quality: "exact",
    note: "Clean 2-pane match (SidePanelOpen adds an arrow inside).",
  },

  // packages/ui/preview-app/* (12 icons used in console-demo, components-gallery, main)
  {
    scope: "preview",
    remixName: "RiAddLine",
    remixIcon: RiAddLine,
    usedIn: "console-demo, components-gallery",
    carbonName: "AddLarge",
    carbonIcon: AddLarge,
    compactName: "Add",
    compactIcon: Add,
    corners: "square",
    cornerDetail: "0px — pure axis-aligned orthogonal bars",
    quality: "exact",
    note: "Use AddLarge (spans 5..27); stock Add spans 8..24 and feels undersized.",
  },
  {
    scope: "preview",
    remixName: "RiContrast2Line",
    remixIcon: RiContrast2Line,
    usedIn: "main (theme toggle)",
    carbonName: "Contrast",
    carbonIcon: Contrast,
    corners: "curved",
    cornerDetail: "Circular half-filled disc",
    quality: "exact",
    note: "Exact visual match for Haku's theme toggle.",
  },
  {
    scope: "preview",
    remixName: "RiDashboardLine",
    remixIcon: RiDashboardLine,
    usedIn: "console-demo (Overview nav)",
    carbonName: "Dashboard",
    carbonIcon: Dashboard,
    corners: "rounded-outer",
    cornerDetail: "A2,2 on 4 outer frame corners (1.0px @ 16px, 1.25px @ 20px); 0px inner",
    quality: "exact",
    note: "Framed chart view; Grid is 4 tiles (16 outer arcs) and feels softer.",
  },
  {
    scope: "preview",
    remixName: "RiDeleteBinLine",
    remixIcon: RiDeleteBinLine,
    usedIn: "console-demo, components-gallery",
    carbonName: "TrashCan",
    carbonIcon: TrashCan,
    corners: "rounded-outer",
    cornerDetail: "a2,2 on bottom 2 bin corners only; lid, handle & flutes are 0px square",
    quality: "exact",
    note: "Exact match; square lid and vertical flutes make it read very crisp.",
    ascii: "trash",
  },
  {
    scope: "preview",
    remixName: "RiExpandUpDownLine",
    remixIcon: RiExpandUpDownLine,
    usedIn: "console-demo (instance switcher)",
    carbonName: "ChevronSort",
    carbonIcon: ChevronSort,
    optical16: true,
    corners: "square",
    cornerDetail: "0px — sharp double chevron, butt caps",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path.",
  },
  {
    scope: "preview",
    remixName: "RiFilter3Line",
    remixIcon: RiFilter3Line,
    usedIn: "console-demo",
    carbonName: "Filter",
    carbonIcon: Filter,
    corners: "rounded-outer",
    cornerDetail: "a2,2 on all 6 outer funnel vertices (1.0px @ 16px, 1.25px @ 20px); 0px inner",
    quality: "minor",
    note: "Metaphor shift: funnel instead of Remix's 3-bar list filter (no 3-bar filter in Carbon).",
  },
  {
    scope: "preview",
    remixName: "RiGlobalLine",
    remixIcon: RiGlobalLine,
    usedIn: "console-demo, components-gallery (Domains nav)",
    carbonName: "Wikis",
    carbonIcon: Wikis,
    corners: "curved",
    cornerDetail: "Circular wireframe sphere + sharp meridian intersections",
    quality: "exact",
    note: "Exact visual match, non-obvious name (Carbon's Globe is a desk globe on a stand).",
    ascii: "globe",
  },
  {
    scope: "preview",
    remixName: "RiInboxLine",
    remixIcon: RiInboxLine,
    usedIn: "console-demo (Mail accounts / Inbox)",
    carbonName: "MessageQueue",
    carbonIcon: MessageQueue,
    corners: "rounded-outer",
    cornerDetail: "a2,2 on bottom 2 tray corners; 4 stacked bars are 0px square",
    quality: "weak",
    note: "GAP — Carbon has no canonical inbox tray icon. MessageQueue is the closest tray-like stand-in (MailAll is reply/forward-all; Box is a lidded crate).",
    ascii: "inbox",
  },
  {
    scope: "preview",
    remixName: "RiMailLine",
    remixIcon: RiMailLine,
    usedIn: "console-demo, components-gallery (Mail nav)",
    carbonName: "Email",
    carbonIcon: Email,
    corners: "rounded-outer",
    cornerDetail: "A2,2 on 4 outer corners + a1,1 at V-flap tip (1.0px @ 16px, 1.25px @ 20px)",
    quality: "exact",
    note: "Exact match; outer 2px arcs are faintly visible at 16px and clear at 20px.",
    ascii: "mail",
  },
  {
    scope: "preview",
    remixName: "RiMore2Line",
    remixIcon: RiMore2Line,
    usedIn: "components-gallery",
    carbonName: "OverflowMenuVertical",
    carbonIcon: OverflowMenuVertical,
    corners: "curved",
    cornerDetail: "Three circular dots (r=2 on 32px grid)",
    quality: "exact",
    note: "Exact match.",
  },
  {
    scope: "preview",
    remixName: "RiRefreshLine",
    remixIcon: RiRefreshLine,
    usedIn: "console-demo, components-gallery",
    carbonName: "Renew",
    carbonIcon: Renew,
    corners: "curved",
    cornerDetail: "Circular loop with 100% square 90° arrowheads",
    quality: "exact",
    note: "Exact match; Restart is a single-arrow alternative with a 16×16 optical path.",
  },
  {
    scope: "preview",
    remixName: "RiSettings3Line",
    remixIcon: RiSettings3Line,
    usedIn: "console-demo, components-gallery",
    carbonName: "Settings",
    carbonIcon: Settings,
    optical16: true,
    corners: "rounded-outer",
    cornerDetail: "A2,2 on 12 outer gear tooth tips (r≈0.9px on 16×16 optical path); 0px tooth roots",
    quality: "exact",
    note: "Exact match; dedicated 16×16 optical path keeps teeth legible at 16px.",
    ascii: "settings",
  },
];

const ROUNDED_AUDIT = MAPPINGS.filter((m) => m.corners === "rounded-outer");
const SQUARE_AUDIT = MAPPINGS.filter((m) => m.corners === "square");
const CURVED_AUDIT = MAPPINGS.filter((m) => m.corners === "curved");
const ASCII_PAIRS = MAPPINGS.filter((m): m is MappingRow & { ascii: AsciiIconName } =>
  Boolean(m.ascii),
);

const OPTICAL_SHOWCASE: { name: string; Icon: CarbonIconType }[] = [
  { name: "Search", Icon: Search },
  { name: "View", Icon: View },
  { name: "ViewOff", Icon: ViewOff },
  { name: "ChevronRight", Icon: ChevronRight },
  { name: "ChevronSort", Icon: ChevronSort },
  { name: "Settings", Icon: Settings },
  { name: "Restart", Icon: Restart },
];

function Ink({
  children,
  tone = "foreground",
}: {
  children: ReactNode;
  tone?: "foreground" | "muted" | "destructive" | "success" | "warning" | "info";
}) {
  return (
    <Text render={<span className="inline-flex items-center justify-center" />} tone={tone}>
      {children}
    </Text>
  );
}

/**
 * Renders a Carbon icon at exact CSS px (unaffected by Haku's 112.5% root font size).
 * In `scaled32` mode, passes `size={32}` so Carbon emits its 32×32 artboard, then constrains
 * the rendered box via inline CSS width/height so optical vs scaled-32 can be judged side by side.
 */
function ExactCarbon({
  Icon,
  px,
  artboard,
}: {
  Icon: CarbonIconType;
  px: number;
  artboard: ArtboardMode;
}) {
  const propSize = artboard === "scaled32" ? 32 : px;
  return (
    <Icon
      size={propSize}
      aria-hidden
      style={{ width: px, height: px, display: "block", flexShrink: 0 }}
    />
  );
}

function MatchBadge({ quality }: { quality: MatchQuality }) {
  if (quality === "exact") {
    return (
      <Badge variant="outline">
        <Text size="xs" tone="success">
          Exact
        </Text>
      </Badge>
    );
  }
  if (quality === "minor") {
    return (
      <Badge variant="outline">
        <Text size="xs" tone="warning">
          Minor shift
        </Text>
      </Badge>
    );
  }
  return (
    <Badge variant="destructive">
      <Text size="xs" tone="destructive">
        Weak / gap
      </Text>
    </Badge>
  );
}

function CornerTag({ kind }: { kind: CornerKind }) {
  if (kind === "square") {
    return (
      <Text size="xs" tone="success" className="shrink-0 whitespace-nowrap">
        0px square
      </Text>
    );
  }
  if (kind === "rounded-outer") {
    return (
      <Text size="xs" tone="warning" className="shrink-0 whitespace-nowrap">
        2px outer arc
      </Text>
    );
  }
  return (
    <Text size="xs" tone="muted" className="shrink-0 whitespace-nowrap">
      Curved form
    </Text>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 border-b border-border pb-2">
        <Text variant="kicker" level={2}>
          {title}
        </Text>
        {description && (
          <Text size="xs" tone="muted">
            {description}
          </Text>
        )}
      </div>
      {children}
    </section>
  );
}

/** Real @haku/ui InputGroup composition mirroring CopyField, wired to Carbon icons. */
function CarbonCopyField({
  label,
  value,
  secret = false,
  artboard,
}: {
  label: string;
  value: string;
  secret?: boolean;
  artboard: ArtboardMode;
}) {
  const [revealed, setRevealed] = useState(false);
  const { copied, copy } = useCopy();
  const masked = secret && !revealed;
  const iconSizeProp = artboard === "scaled32" ? 32 : 16;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label>{label}</Label>
      <InputGroup>
        <InputGroupInput
          readOnly
          value={masked ? "•".repeat(Math.min(value.length, 32)) : value}
          autoComplete="off"
          spellCheck={false}
          className="truncate"
        />
        <InputGroupAddon align="inline-end" className="gap-1">
          {secret && (
            <InputGroupButton
              size="icon-xs"
              aria-label={revealed ? `Hide ${label}` : `Show ${label}`}
              aria-pressed={revealed}
              onClick={() => setRevealed((r) => !r)}
            >
              {revealed ? <ViewOff size={iconSizeProp} /> : <View size={iconSizeProp} />}
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${label}`}
            onClick={() => void copy(value)}
          >
            {copied ? <Checkmark size={iconSizeProp} /> : <Copy size={iconSizeProp} />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

const NAV_ITEMS: { key: string; label: string; Icon: CarbonIconType; count?: number }[] = [
  { key: "overview", label: "Overview", Icon: Dashboard },
  { key: "domains", label: "Domains", Icon: Wikis, count: 4 },
  { key: "mail", label: "Mail", Icon: Email, count: 128 },
  { key: "inbox", label: "Mail accounts", Icon: MessageQueue, count: 12 },
  { key: "settings", label: "Settings", Icon: Settings },
];

export function VariantPackCarbon() {
  const [artboard, setArtboard] = useState<ArtboardMode>("optical");
  const [proportion, setProportion] = useState<ProportionMode>("large");
  const [activeNav, setActiveNav] = useState("mail");

  const srcCount = MAPPINGS.filter((m) => m.scope === "src").length;
  const previewCount = MAPPINGS.filter((m) => m.scope === "preview").length;
  const AddIcon = proportion === "large" ? AddLarge : Add;
  const CloseIcon = proportion === "large" ? CloseLarge : Close;
  const buttonSizeProp = artboard === "scaled32" ? 32 : 16;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-10 px-6 pt-6 pb-20">
      {/* 5. Top evaluation note: licence, count, gaps, 16px sharpness, tree-shaking, verdict */}
      <div className="flex flex-col gap-4">
        <PageHeader>
          <PageHeaderRow>
            <PageHeaderTitle>Carbon Icons</PageHeaderTitle>
            <div className="flex items-center gap-2">
              <Badge variant="outline">Apache-2.0</Badge>
              <Badge variant="outline">@carbon/icons-react 11.93.0</Badge>
              <Badge>Conditional pass</Badge>
            </div>
          </PageHeaderRow>
          <PageHeaderDescription>
            IBM Carbon&apos;s technical enterprise icon set: expanded filled paths, 2px stroke on a
            32×32 grid (1.0px at 16px), butt stroke caps, 0px inner corners, and 2px outer arcs on
            rectangular silhouettes.
          </PageHeaderDescription>
        </PageHeader>

        <div className="grid grid-cols-1 gap-px border border-border bg-border md:grid-cols-3">
          <div className="flex flex-col gap-1 bg-card p-4">
            <Text variant="kicker" level={2}>
              Licence &amp; size
            </Text>
            <Text size="sm">Apache-2.0 · 2,788 exports</Text>
            <Text size="xs" tone="muted">
              IBM Corp. Apache-2.0 fits Haku&apos;s AGPL-3.0-only repo cleanly. 2,788 React icon
              components in v11.93.0 (outline, filled, and IBM infrastructure domain glyphs).
            </Text>
          </div>

          <div className="flex flex-col gap-1 bg-card p-4">
            <Text variant="kicker" level={2}>
              Coverage gaps
            </Text>
            <Text size="sm">23 / 24 covered · 1 real gap</Text>
            <Text size="xs" tone="muted">
              No canonical inbox tray for RiInboxLine (MessageQueue is the closest tray-like
              fallback; MailAll is reply/forward-all). RiFilter3Line becomes funnel Filter;
              RiGlobalLine is named Wikis (Globe is a desk globe on a stand).
            </Text>
          </div>

          <div className="flex flex-col gap-1 bg-card p-4">
            <Text variant="kicker" level={2}>
              Sharpness at 16px
            </Text>
            <Text size="sm">High · native 16×16 optical paths</Text>
            <Text size="xs" tone="muted">
              Search, View, ViewOff, Chevron*, ChevronSort, and Settings swap to dedicated 16×16
              viewBoxes at size=&#123;16&#125;. Other icons scale 2px/32px to a crisp 1.0px hairline
              (lighter than Remix&apos;s 1.33px at 16px).
            </Text>
          </div>

          <div className="flex flex-col gap-1 bg-card p-4">
            <Text variant="kicker" level={2}>
              Tree-shaking &amp; imports
            </Text>
            <Text size="sm">sideEffects: false · 46 ESM buckets</Text>
            <Text size="xs" tone="muted">
              Named imports from @carbon/icons-react pull from es/index.js with /*#__PURE__*/
              annotations (prod tree-shakes cleanly); per-icon paths (@carbon/icons-react/es/Email)
              also exist. Caveat: Icon.js imports prop-types at runtime.
            </Text>
          </div>

          <div className="flex flex-col gap-1 bg-card p-4">
            <Text variant="kicker" level={2}>
              Square-corner audit
            </Text>
            <Text size="sm">8 of 24 icons carry 2px outer arcs</Text>
            <Text size="xs" tone="muted">
              Copy, OpenPanelLeft, Email, Dashboard, TrashCan, Filter, MessageQueue, Settings. That
              is 1.0px radius at 16px (barely noticeable) and 1.25px at 20px (clearly visible) —
              inner corners stay 0px sharp.
            </Text>
          </div>

          <div className="flex flex-col gap-1 bg-card p-4">
            <Text variant="kicker" level={2}>
              Verdict for Haku
            </Text>
            <Text size="sm">Strongest non-pixel general pack, with two caveats</Text>
            <Text size="xs" tone="muted">
              Reads far closer to CommitMono and Remix than Lucide, Tabler, or Phosphor thanks to
              butt caps and 0px inner corners. Adopt only if 1px outer rounding at 16px (1.25px at
              20px) and 1 custom Inbox SVG are acceptable.
            </Text>
          </div>
        </div>
      </div>

      {/* Square-corner deep dive (explicitly requested in brief) */}
      <Section
        title="Square-corner audit — where Carbon stays rounded"
        description="IBM Carbon's icon spec rounds outer rectangular corners to r=2 on a 32×32 grid (1.0px at 16px, 1.25px at 20px) while keeping inner cutouts 0px sharp and stroke ends butt-capped. For comparison, Remix uses r=1 on 24×24 (0.67px at 16px) and Lucide uses rx=2 on 24×24 (1.33px at 16px) plus round caps."
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {ROUNDED_AUDIT.map((row) => {
            const RemixIcon = row.remixIcon;
            return (
              <div
                key={row.remixName}
                className="flex flex-col gap-3 border border-border bg-card p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <Text variant="code" size="xs">
                      {row.carbonName}
                    </Text>
                    <Text size="xs" tone="muted">
                      {row.remixName} ({row.scope})
                    </Text>
                  </div>
                  <CornerTag kind={row.corners} />
                </div>

                <div className="flex items-end justify-between gap-2 border border-border/70 bg-background px-3 py-2">
                  <div className="flex flex-col items-center gap-1">
                    <Ink tone="muted">
                      <RemixIcon
                        size={16}
                        style={{ width: 16, height: 16, display: "block" }}
                        aria-hidden
                      />
                    </Ink>
                    <Text size="xs" tone="muted">
                      Ri 16
                    </Text>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <Ink>
                      <ExactCarbon Icon={row.carbonIcon} px={16} artboard={artboard} />
                    </Ink>
                    <Text size="xs" tone="muted">
                      16px
                    </Text>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <Ink>
                      <ExactCarbon Icon={row.carbonIcon} px={20} artboard={artboard} />
                    </Ink>
                    <Text size="xs" tone="muted">
                      20px
                    </Text>
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <Ink>
                      <ExactCarbon Icon={row.carbonIcon} px={32} artboard={artboard} />
                    </Ink>
                    <Text size="xs" tone="muted">
                      32px
                    </Text>
                  </div>
                </div>

                <Text size="xs" tone="muted">
                  {row.cornerDetail}
                </Text>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-4 border border-border bg-card p-4 md:grid-cols-3">
          <div className="flex flex-col gap-1">
            <Text variant="heading" level={3} size="xs">
              Visibility at 16px (1.0px radius)
            </Text>
            <Text size="xs" tone="muted">
              Barely visible on TrashCan, MessageQueue, and Copy; faintly noticeable on Email,
              OpenPanelLeft, Dashboard, and Filter when sitting inside a 0px-radius Haku button.
              Sharp 90° inner corners prevent the puffy look of Lucide/Tabler.
            </Text>
          </div>

          <div className="flex flex-col gap-1 border-t border-border pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
            <Text variant="heading" level={3} size="xs">
              Visibility at 20px (1.25px radius)
            </Text>
            <Text size="xs" tone="muted">
              Clearly visible on Email, OpenPanelLeft, Dashboard, Copy, and Filter. The outer arc
              softens the silhouette next to Haku&apos;s crisp borders, though still far tighter
              than rounded-stroke packs.
            </Text>
          </div>

          <div className="flex flex-col gap-1 border-t border-border pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
            <Text variant="heading" level={3} size="xs">
              Remaining 16 icons (zero outer box arcs)
            </Text>
            <Text size="xs" tone="muted">
              {SQUARE_AUDIT.length} strictly 0px-square ({SQUARE_AUDIT.map((r) => r.carbonName).join(", ")})
              and {CURVED_AUDIT.length} naturally curved/circular (
              {CURVED_AUDIT.map((r) => r.carbonName).join(", ")} — with square stroke ends on
              Search, ViewOff, and square 90° arrowheads on Renew).
            </Text>
          </div>
        </div>
      </Section>

      {/* 4. Pack options that matter for Haku */}
      <Section
        title="Pack options for Haku"
        description="Carbon compiles every stroke into expanded filled <path fill='currentColor'> vectors — there are no strokeWidth, weight, strokeLinecap, or strokeLinejoin props (and CSS stroke-* overrides do nothing). Below are the real levers Carbon exposes, with the recommended Haku setup active by default."
      >
        <div className="flex flex-col gap-4 border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Text variant="heading" level={3} size="xs">
                  Artboard selection (size prop)
                </Text>
                {artboard === "optical" && <Badge variant="outline">Recommended</Badge>}
              </div>
              <Text size="xs" tone="muted">
                Passing size=&#123;16&#125; switches optical icons to dedicated 16×16 paths. Forcing
                size=&#123;32&#125; scaled to 16px via CSS shows the optical difference.
              </Text>
            </div>
            <SegmentedControl
              aria-label="Carbon artboard mode"
              value={artboard}
              onValueChange={(v) => setArtboard(v as ArtboardMode)}
              options={[
                { value: "optical", label: "Native optical (rec)" },
                { value: "scaled32", label: "Scaled 32×32" },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <Text variant="heading" level={3} size="xs">
                  Cross &amp; plus glyph scale
                </Text>
                {proportion === "large" && <Badge variant="outline">Recommended</Badge>}
              </div>
              <Text size="xs" tone="muted">
                Carbon ships compact Add/Close (span 8..24) alongside AddLarge/CloseLarge (span
                5..27 / 6..26). Large matches Haku&apos;s button proportions and Remix weight.
              </Text>
            </div>
            <SegmentedControl
              aria-label="Carbon Add and Close scale"
              value={proportion}
              onValueChange={(v) => setProportion(v as ProportionMode)}
              options={[
                { value: "large", label: "AddLarge / CloseLarge (rec)" },
                { value: "compact", label: "Stock Add / Close" },
              ]}
            />
          </div>

          {/* Optical 16px vs Scaled 32px side-by-side strip */}
          <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 md:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Text variant="heading" level={3} size="xs">
                Optical 16×16 vs scaled 32×32 at 16px
              </Text>
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between border border-border/70 bg-background px-3 py-2">
                  <Text size="xs" tone="muted">
                    Optical 16
                  </Text>
                  <div className="flex items-center gap-3">
                    {OPTICAL_SHOWCASE.map(({ name, Icon }) => (
                      <Ink key={name}>
                        <ExactCarbon Icon={Icon} px={16} artboard="optical" />
                      </Ink>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between border border-border/70 bg-background px-3 py-2">
                  <Text size="xs" tone="muted">
                    Scaled 32
                  </Text>
                  <div className="flex items-center gap-3">
                    {OPTICAL_SHOWCASE.map(({ name, Icon }) => (
                      <Ink key={name}>
                        <ExactCarbon Icon={Icon} px={16} artboard="scaled32" />
                      </Ink>
                    ))}
                  </div>
                </div>
              </div>
              <Text size="xs" tone="muted">
                Notice Search, View, ChevronRight, and Settings: native 16×16 paths rebalance line
                thickness and aperture so counters do not pinch.
              </Text>
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
              <Text variant="heading" level={3} size="xs">
                Add / Close vs AddLarge / CloseLarge (16px &amp; 20px)
              </Text>
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between border border-border/70 bg-background px-3 py-2">
                  <Text size="xs" tone="muted">
                    Large (rec)
                  </Text>
                  <div className="flex items-center gap-3">
                    <Ink>
                      <ExactCarbon Icon={AddLarge} px={16} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={CloseLarge} px={16} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={AddLarge} px={20} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={CloseLarge} px={20} artboard={artboard} />
                    </Ink>
                  </div>
                </div>
                <div className="flex items-center justify-between border border-border/70 bg-background px-3 py-2">
                  <Text size="xs" tone="muted">
                    Stock
                  </Text>
                  <div className="flex items-center gap-3">
                    <Ink>
                      <ExactCarbon Icon={Add} px={16} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={Close} px={16} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={Add} px={20} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={Close} px={20} artboard={artboard} />
                    </Ink>
                  </div>
                </div>
              </div>
              <Text size="xs" tone="muted">
                Stock Add and Close leave 25% empty margin on every side; Large matches Remix&apos;s
                visual footprint.
              </Text>
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
              <Text variant="heading" level={3} size="xs">
                Outline (rec) vs Filled variants (20px)
              </Text>
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between border border-border/70 bg-background px-3 py-2">
                  <Text size="xs" tone="muted">
                    Outline (rec)
                  </Text>
                  <div className="flex items-center gap-3">
                    <Ink>
                      <ExactCarbon Icon={OpenPanelLeft} px={20} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={Filter} px={20} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={Checkmark} px={20} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={Dashboard} px={20} artboard={artboard} />
                    </Ink>
                  </div>
                </div>
                <div className="flex items-center justify-between border border-border/70 bg-background px-3 py-2">
                  <Text size="xs" tone="muted">
                    Filled / Grid
                  </Text>
                  <div className="flex items-center gap-3">
                    <Ink>
                      <ExactCarbon Icon={OpenPanelFilledLeft} px={20} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={FilterFilled} px={20} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={CheckmarkFilled} px={20} artboard={artboard} />
                    </Ink>
                    <Ink>
                      <ExactCarbon Icon={Grid} px={20} artboard={artboard} />
                    </Ink>
                  </div>
                </div>
              </div>
              <Text size="xs" tone="muted">
                Outline keeps Haku&apos;s light technical density; filled glyphs overpower
                CommitMono 400. Note also: inside @haku/ui Buttons (svg-4 = 18px), leave Carbon at
                default size=&#123;16&#125; so optical 16px paths stay active.
              </Text>
            </div>
          </div>
        </div>
      </Section>

      {/* 1. Full Remix -> Carbon mapping table */}
      <Section
        title="Remix to Carbon mapping"
        description={`All ${MAPPINGS.length} Remix icons used in @haku/ui today (${srcCount} in src/components, ${previewCount} in preview-app). Rendered at exact 16px and 20px CSS pixels via inline px box + size prop — not size-4 (18px) or size-5 (22.5px) at Haku's 112.5% root font size.`}
      >
        <div className="border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scope</TableHead>
                <TableHead>Remix icon</TableHead>
                <TableHead>Ri 16px</TableHead>
                <TableHead>Carbon icon</TableHead>
                <TableHead>16px</TableHead>
                <TableHead>20px</TableHead>
                <TableHead>Corners</TableHead>
                <TableHead>Match</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {MAPPINGS.map((row) => {
                const RemixIcon = row.remixIcon;
                const useCompact = proportion === "compact" && row.compactIcon && row.compactName;
                const CarbonComp = useCompact ? row.compactIcon! : row.carbonIcon;
                const carbonLabel = useCompact ? row.compactName! : row.carbonName;
                return (
                  <TableRow key={row.remixName}>
                    <TableCell>
                      <Text size="xs" tone={row.scope === "src" ? "foreground" : "muted"}>
                        {row.scope}
                      </Text>
                    </TableCell>
                    <TableCell className="max-w-48 whitespace-normal">
                      <div className="flex flex-col items-start gap-0.5">
                        <Text variant="code" size="xs">
                          {row.remixName}
                        </Text>
                        <Text size="xs" tone="muted">
                          {row.usedIn}
                        </Text>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Ink tone="muted">
                        <RemixIcon
                          size={16}
                          style={{ width: 16, height: 16, display: "block" }}
                          aria-hidden
                        />
                      </Ink>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-0.5">
                        <Text variant="code" size="xs">
                          {carbonLabel}
                        </Text>
                        {row.optical16 && (
                          <Text size="xs" tone="info">
                            optical 16px
                          </Text>
                        )}
                        {row.optical20 && (
                          <Text size="xs" tone="info">
                            optical 20/24px
                          </Text>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <span
                        className="inline-flex items-center justify-center border border-border/60 bg-background"
                        style={{ width: 24, height: 24 }}
                      >
                        <Ink>
                          <ExactCarbon Icon={CarbonComp} px={16} artboard={artboard} />
                        </Ink>
                      </span>
                    </TableCell>
                    <TableCell>
                      <span
                        className="inline-flex items-center justify-center border border-border/60 bg-background"
                        style={{ width: 28, height: 28 }}
                      >
                        <Ink>
                          <ExactCarbon Icon={CarbonComp} px={20} artboard={artboard} />
                        </Ink>
                      </span>
                    </TableCell>
                    <TableCell>
                      <CornerTag kind={row.corners} />
                    </TableCell>
                    <TableCell>
                      <MatchBadge quality={row.quality} />
                    </TableCell>
                    <TableCell className="max-w-xs whitespace-normal">
                      <Text size="xs" tone="muted">
                        {row.note}
                      </Text>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Section>

      {/* 2. Carbon next to coverage-ASCII AsciiIcon */}
      <Section
        title="Next to coverage-ASCII AsciiIcon"
        description="Every icon shared between Haku's Remix usage and packages/ui/preview-app/ascii-icons/ (9 of 24). Carbon's 1px hairline stroke and square caps sit closer to CommitMono ASCII art than rounded packs, though the 2px outer box arcs still break strict rectilinear alignment."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ASCII_PAIRS.map((row) => {
            const useCompact = proportion === "compact" && row.compactIcon && row.compactName;
            const CarbonComp = useCompact ? row.compactIcon! : row.carbonIcon;
            const carbonLabel = useCompact ? row.compactName! : row.carbonName;
            return (
              <div
                key={row.remixName}
                className="flex flex-col gap-3 border border-border bg-card p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Text variant="code" size="xs">
                      {row.ascii}
                    </Text>
                    <Text size="xs" tone="muted">
                      → {carbonLabel}
                    </Text>
                  </div>
                  <MatchBadge quality={row.quality} />
                </div>

                <div className="flex items-center justify-between gap-4 border border-border/70 bg-background px-4 py-3">
                  <div className="flex flex-col items-center gap-1">
                    <Ink>
                      <AsciiIcon name={row.ascii} size={64} />
                    </Ink>
                    <Text size="xs" tone="muted">
                      AsciiIcon 64px
                    </Text>
                  </div>

                  <div className="flex items-end gap-3">
                    <div className="flex flex-col items-center gap-1">
                      <Ink>
                        <ExactCarbon Icon={CarbonComp} px={16} artboard={artboard} />
                      </Ink>
                      <Text size="xs" tone="muted">
                        16px
                      </Text>
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <Ink>
                        <ExactCarbon Icon={CarbonComp} px={20} artboard={artboard} />
                      </Ink>
                      <Text size="xs" tone="muted">
                        20px
                      </Text>
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <Ink>
                        <ExactCarbon Icon={CarbonComp} px={32} artboard={artboard} />
                      </Ink>
                      <Text size="xs" tone="muted">
                        32px
                      </Text>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <CornerTag kind={row.corners} />
                  <Text size="xs" tone="muted">
                    {row.optical16 ? "optical 16px" : "32×32 grid"}
                  </Text>
                </div>
              </div>
            );
          })}
        </div>

        {/* Empty-state family pairing test */}
        <div className="flex flex-col items-center gap-4 border border-border bg-card px-6 py-8 text-center">
          <Ink>
            <AsciiIcon name="mail" size={112} />
          </Ink>
          <div className="flex max-w-md flex-col gap-1">
            <Text variant="heading" level={3} size="md">
              No messages in inbox
            </Text>
            <Text size="xs" tone="muted">
              Family check: large coverage-ASCII artwork above quiet Carbon inline buttons. The
              square stroke ends and light hairline weight sit comfortably alongside the character
              grid without competing with it.
            </Text>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button>
              <AddIcon size={buttonSizeProp} aria-hidden />
              Add mail account
            </Button>
            <Button variant="outline">
              <Renew size={buttonSizeProp} aria-hidden />
              Refresh
            </Button>
          </div>
        </div>
      </Section>

      {/* 3. In context with real @haku/ui components */}
      <Section
        title="In context with @haku/ui"
        description="Real @haku/ui controls inherit currentColor and size child SVGs with svg-4 (18px) and svg-3 (13.5px). Toggle light and dark in the top-right bar to judge stroke legibility in both themes."
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Outline icon buttons */}
          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="sm">
              Outline icon buttons
            </Text>

            <div className="flex flex-col gap-2">
              <Text size="xs" tone="muted">
                size=&quot;icon&quot; (36px box, svg-4 = 18px)
              </Text>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="icon" aria-label="Copy">
                  <Copy size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon" aria-label="Refresh">
                  <Renew size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon" aria-label="Filter">
                  <Filter size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon" aria-label="Search">
                  <Search size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon" aria-label="Toggle sidebar">
                  <OpenPanelLeft size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon" aria-label="Settings">
                  <Settings size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon" aria-label="Close">
                  <CloseIcon size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="destructive" size="icon" aria-label="Delete">
                  <TrashCan size={buttonSizeProp} aria-hidden />
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <Text size="xs" tone="muted">
                Icon button size ladder: icon-xs (svg-3 = 13.5px), icon-sm, icon, icon-lg
              </Text>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="icon-xs" aria-label="Copy xs">
                  <Copy size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon-sm" aria-label="Copy sm">
                  <Copy size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon" aria-label="Copy default">
                  <Copy size={buttonSizeProp} aria-hidden />
                </Button>
                <Button variant="outline" size="icon-lg" aria-label="Copy lg">
                  <Copy size={buttonSizeProp} aria-hidden />
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <Text size="xs" tone="muted">
                Icon + CommitMono label (one primary action, outline secondaries)
              </Text>
              <div className="flex flex-wrap items-center gap-2">
                <Button>
                  <AddIcon size={buttonSizeProp} aria-hidden />
                  Add domain
                </Button>
                <Button variant="outline">
                  <Renew size={buttonSizeProp} aria-hidden />
                  Verify DNS
                </Button>
                <Button variant="outline">
                  <Filter size={buttonSizeProp} aria-hidden />
                  Filter
                </Button>
                <Button variant="destructive">
                  <TrashCan size={buttonSizeProp} aria-hidden />
                  Delete
                </Button>
              </div>
            </div>
          </div>

          {/* Copy field */}
          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="sm">
              Copy field
            </Text>

            <CarbonCopyField
              label="SPF record (Carbon)"
              value="v=spf1 include:_spf.haku.email ~all"
              artboard={artboard}
            />

            <CarbonCopyField
              label="SMTP password (Carbon, secret)"
              value="hk_live_9f8a7c6b5d4e3f2a1b0c9d8e7f6a5b4c"
              secret
              artboard={artboard}
            />

            <div className="border-t border-border pt-3">
              <CopyField
                label="Current @haku/ui CopyField (Remix, for comparison)"
                value="hk_live_9f8a7c6b5d4e3f2a1b0c9d8e7f6a5b4c"
                secret
              />
            </div>
          </div>
        </div>

        {/* Real Sidebar nav with one active row */}
        <div className="flex flex-col gap-2">
          <Text size="xs" tone="muted">
            Sidebar nav — click any row to move the active state and › caret (notice Mail accounts
            uses MessageQueue because Carbon lacks an inbox tray)
          </Text>
          <div className="relative h-[28rem] transform-gpu overflow-hidden border border-border">
            <Text render={<SidebarProvider className="h-full min-h-0" />} size="sm">
              <Sidebar className="absolute! h-full!">
                <SidebarHeader className="gap-2 p-3">
                  <div className="flex items-center justify-between px-2 pt-1">
                    <Text variant="heading" level={3} size="sm">
                      haku.
                    </Text>
                    <Button variant="outline" size="icon-xs" aria-label="Collapse sidebar">
                      <OpenPanelLeft size={buttonSizeProp} aria-hidden />
                    </Button>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-between px-2"
                    aria-label="Switch instance"
                  >
                    <span>prod-eu-1</span>
                    <ChevronSort size={buttonSizeProp} aria-hidden />
                  </Button>
                </SidebarHeader>
                <SidebarContent className="px-2">
                  <SidebarGroup>
                    <SidebarGroupLabel>Instance</SidebarGroupLabel>
                    <SidebarMenu>
                      {NAV_ITEMS.map(({ key, label, Icon, count }) => (
                        <SidebarMenuItem key={key}>
                          <SidebarMenuButton
                            isActive={activeNav === key}
                            onClick={() => setActiveNav(key)}
                          >
                            <Icon size={buttonSizeProp} aria-hidden />
                            <span>{label}</span>
                          </SidebarMenuButton>
                          {count !== undefined && <SidebarMenuBadge>{count}</SidebarMenuBadge>}
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroup>
                </SidebarContent>
              </Sidebar>

              <SidebarInset className="min-w-0 p-6">
                <div className="flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                    <div className="flex items-center gap-2">
                      <Text size="xs" tone="muted">
                        prod-eu-1
                      </Text>
                      <Ink tone="muted">
                        <ExactCarbon Icon={ChevronRight} px={16} artboard={artboard} />
                      </Ink>
                      <Text size="xs" className="capitalize">
                        {activeNav}
                      </Text>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="icon-sm" aria-label="Refresh view">
                        <Renew size={buttonSizeProp} aria-hidden />
                      </Button>
                      <Button variant="outline" size="icon-sm" aria-label="More actions">
                        <OverflowMenuVertical size={buttonSizeProp} aria-hidden />
                      </Button>
                    </div>
                  </div>
                  <Text size="xs" tone="muted">
                    Active row inherits Haku&apos;s SidebarMenuButton styling (svg-4 = 18px) and
                    currentColor. Carbon&apos;s 1px hairline weight keeps the sidebar calm and
                    technical in both dark and light themes; Email&apos;s 2px outer arcs are subtle
                    here at 18px, while MessageQueue is visibly a stand-in for an inbox tray.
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
