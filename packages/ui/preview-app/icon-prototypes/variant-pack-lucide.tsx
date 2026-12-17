// PROTOTYPE (#210) round 3, candidate pack: Lucide (lucide-react v1.91.0, ISC).
// Throwaway evaluation page: no tests, no abstractions.
import { useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsUpDown,
  Contrast,
  Copy,
  Ellipsis,
  EllipsisVertical,
  Eye,
  EyeOff,
  Globe,
  Inbox,
  LayoutDashboard,
  ListFilter,
  Mail,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash,
  X,
  type LucideIcon,
} from "lucide-react";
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

type Linecap = "butt" | "square" | "round";
type Linejoin = "miter" | "round" | "bevel";

type PackStyle = {
  strokeWidth: number;
  strokeLinecap: Linecap;
  strokeLinejoin: Linejoin;
  nonScalingStroke: boolean;
};

const RECOMMENDED: PackStyle = {
  strokeWidth: 1.75,
  strokeLinecap: "butt",
  strokeLinejoin: "miter",
  nonScalingStroke: false,
};

const STOCK: PackStyle = {
  strokeWidth: 2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  nonScalingStroke: false,
};

const PRESETS: {
  id: string;
  label: string;
  badge?: string;
  note: string;
  style: PackStyle;
}[] = [
  {
    id: "recommended",
    label: "Recommended for Haku",
    badge: "Recommended",
    note: "strokeWidth 1.75, linecap butt, linejoin miter. Matches CommitMono 400 weight and sharpens open ends and 90° joints without overhang.",
    style: RECOMMENDED,
  },
  {
    id: "stock",
    label: "Stock Lucide",
    note: "strokeWidth 2, linecap round, linejoin round. Ships by default; reads slightly heavy and rounded next to CommitMono.",
    style: STOCK,
  },
  {
    id: "square-light",
    label: "Thin square caps",
    note: "strokeWidth 1.5, linecap square, linejoin miter. Crisper at 20px, but square caps extend by half a stroke and pinch EyeOff.",
    style: {
      strokeWidth: 1.5,
      strokeLinecap: "square",
      strokeLinejoin: "miter",
      nonScalingStroke: false,
    },
  },
  {
    id: "non-scaling",
    label: "Non-scaling stroke",
    note: "nonScalingStroke + strokeWidth 1.5, butt/miter. Locks strokes to 1.5 CSS px at 13.5px (svg-3), 16px, 18px (svg-4) and 20px.",
    style: {
      strokeWidth: 1.5,
      strokeLinecap: "butt",
      strokeLinejoin: "miter",
      nonScalingStroke: true,
    },
  },
];

type MatchQuality = "exact" | "minor" | "weak";

type MappingRow = {
  scope: "src" | "preview";
  remixName: string;
  remixIcon: RemixiconComponentType;
  usedIn: string;
  lucideName: string;
  lucideAlias?: string;
  lucideIcon: LucideIcon;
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
    lucideName: "ChevronDown",
    lucideIcon: ChevronDown,
    quality: "exact",
    note: "Clean match; miter join sharpens the apex.",
  },
  {
    scope: "src",
    remixName: "RiArrowLeftSLine",
    remixIcon: RiArrowLeftSLine,
    usedIn: "pagination",
    lucideName: "ChevronLeft",
    lucideIcon: ChevronLeft,
    quality: "exact",
    note: "Clean match; could also become a text glyph (#210).",
  },
  {
    scope: "src",
    remixName: "RiArrowRightSLine",
    remixIcon: RiArrowRightSLine,
    usedIn: "breadcrumb, dropdown-menu, pagination",
    lucideName: "ChevronRight",
    lucideIcon: ChevronRight,
    quality: "exact",
    note: "Clean match; pairs with Haku's › caret.",
  },
  {
    scope: "src",
    remixName: "RiArrowUpSLine",
    remixIcon: RiArrowUpSLine,
    usedIn: "select",
    lucideName: "ChevronUp",
    lucideIcon: ChevronUp,
    quality: "exact",
    note: "Clean match.",
  },
  {
    scope: "src",
    remixName: "RiCheckLine",
    remixIcon: RiCheckLine,
    usedIn: "code-block, combobox, command, copy-field, dropdown-menu, select",
    lucideName: "Check",
    lucideIcon: Check,
    quality: "exact",
    note: "Clean match; sharpens nicely with butt/miter.",
    ascii: "check",
  },
  {
    scope: "src",
    remixName: "RiCloseLine",
    remixIcon: RiCloseLine,
    usedIn: "combobox, dialog, sheet",
    lucideName: "X",
    lucideIcon: X,
    quality: "exact",
    note: "Clean match.",
    ascii: "close",
  },
  {
    scope: "src",
    remixName: "RiEyeLine",
    remixIcon: RiEyeLine,
    usedIn: "copy-field",
    lucideName: "Eye",
    lucideIcon: Eye,
    quality: "exact",
    note: "Readable at 16px; slightly taller aperture than Remix.",
  },
  {
    scope: "src",
    remixName: "RiEyeOffLine",
    remixIcon: RiEyeOffLine,
    usedIn: "copy-field",
    lucideName: "EyeOff",
    lucideIcon: EyeOff,
    quality: "exact",
    note: "Clean at butt/round; square linecap slightly pinches the slash gap.",
  },
  {
    scope: "src",
    remixName: "RiFileCopyLine",
    remixIcon: RiFileCopyLine,
    usedIn: "code-block, copy-field",
    lucideName: "Copy",
    lucideIcon: Copy,
    quality: "minor",
    note: "Baked rx=2 rounded corners feel softer than Haku's square frames.",
  },
  {
    scope: "src",
    remixName: "RiMoreLine",
    remixIcon: RiMoreLine,
    usedIn: "breadcrumb",
    lucideName: "Ellipsis",
    lucideAlias: "MoreHorizontal",
    lucideIcon: Ellipsis,
    quality: "exact",
    note: "Three r=1 circles; unaffected by square/butt linecap.",
    ascii: "more",
  },
  {
    scope: "src",
    remixName: "RiSearchLine",
    remixIcon: RiSearchLine,
    usedIn: "command",
    lucideName: "Search",
    lucideIcon: Search,
    quality: "exact",
    note: "Crisp at both 16px and 20px.",
    ascii: "search",
  },
  {
    scope: "src",
    remixName: "RiSideBarLine",
    remixIcon: RiSideBarLine,
    usedIn: "sidebar",
    lucideName: "PanelLeft",
    lucideAlias: "Sidebar",
    lucideIcon: PanelLeft,
    quality: "minor",
    note: "Baked rx=2 rounded outer box; Remix is nearly square (r=1).",
  },

  // packages/ui/preview-app/* (12 additional icons used in console-demo, components-gallery, main)
  {
    scope: "preview",
    remixName: "RiAddLine",
    remixIcon: RiAddLine,
    usedIn: "components-gallery, console-demo",
    lucideName: "Plus",
    lucideIcon: Plus,
    quality: "exact",
    note: "Clean match; crisp 1px-like arms with butt caps.",
  },
  {
    scope: "preview",
    remixName: "RiContrast2Line",
    remixIcon: RiContrast2Line,
    usedIn: "main (theme toggle)",
    lucideName: "Contrast",
    lucideIcon: Contrast,
    quality: "weak",
    note: "Draws a stroked inner semicircle instead of a half-filled disc; busier at 16px.",
  },
  {
    scope: "preview",
    remixName: "RiDashboardLine",
    remixIcon: RiDashboardLine,
    usedIn: "console-demo",
    lucideName: "LayoutDashboard",
    lucideIcon: LayoutDashboard,
    quality: "exact",
    note: "Same 4-tile masonry layout as Remix; rx=1 corners stay fairly crisp.",
  },
  {
    scope: "preview",
    remixName: "RiDeleteBinLine",
    remixIcon: RiDeleteBinLine,
    usedIn: "components-gallery, console-demo",
    lucideName: "Trash",
    lucideAlias: "Trash2",
    lucideIcon: Trash,
    quality: "exact",
    note: "Same two inner slats as Remix; slightly rounded bottom corners.",
    ascii: "trash",
  },
  {
    scope: "preview",
    remixName: "RiExpandUpDownLine",
    remixIcon: RiExpandUpDownLine,
    usedIn: "console-demo",
    lucideName: "ChevronsUpDown",
    lucideIcon: ChevronsUpDown,
    quality: "exact",
    note: "Clean match; miter join sharpens both chevrons.",
  },
  {
    scope: "preview",
    remixName: "RiFilter3Line",
    remixIcon: RiFilter3Line,
    usedIn: "console-demo",
    lucideName: "ListFilter",
    lucideIcon: ListFilter,
    quality: "exact",
    note: "Exact 3-bar geometry match (use Funnel if a cone silhouette is preferred).",
  },
  {
    scope: "preview",
    remixName: "RiGlobalLine",
    remixIcon: RiGlobalLine,
    usedIn: "components-gallery, console-demo",
    lucideName: "Globe",
    lucideIcon: Globe,
    quality: "exact",
    note: "Single meridian + equator stays cleaner at 16px than denser globes.",
    ascii: "globe",
  },
  {
    scope: "preview",
    remixName: "RiInboxLine",
    remixIcon: RiInboxLine,
    usedIn: "console-demo",
    lucideName: "Inbox",
    lucideIcon: Inbox,
    quality: "minor",
    note: "Functional match, though rounded outer corners soften the tray.",
    ascii: "inbox",
  },
  {
    scope: "preview",
    remixName: "RiMailLine",
    remixIcon: RiMailLine,
    usedIn: "components-gallery, console-demo",
    lucideName: "Mail",
    lucideIcon: Mail,
    quality: "minor",
    note: "Baked rx=2 corners and rounded flap tip feel noticeably friendlier than Remix.",
    ascii: "mail",
  },
  {
    scope: "preview",
    remixName: "RiMore2Line",
    remixIcon: RiMore2Line,
    usedIn: "components-gallery",
    lucideName: "EllipsisVertical",
    lucideAlias: "MoreVertical",
    lucideIcon: EllipsisVertical,
    quality: "exact",
    note: "Clean match.",
  },
  {
    scope: "preview",
    remixName: "RiRefreshLine",
    remixIcon: RiRefreshLine,
    usedIn: "components-gallery, console-demo",
    lucideName: "RefreshCw",
    lucideIcon: RefreshCw,
    quality: "exact",
    note: "Same twin-arrow loop as Remix; RotateCw is a simpler 1-arrow alternative.",
  },
  {
    scope: "preview",
    remixName: "RiSettings3Line",
    remixIcon: RiSettings3Line,
    usedIn: "components-gallery, console-demo",
    lucideName: "Settings",
    lucideIcon: Settings,
    quality: "minor",
    note: "6-lobe wavy gear softens slightly at 16px (Cog with 8 teeth muddies further).",
    ascii: "settings",
  },
];

const ASCII_OVERLAP = MAPPINGS.filter(
  (m): m is MappingRow & { ascii: AsciiIconName } => m.ascii !== undefined,
);

const TUNE_SAMPLE: { name: string; Icon: LucideIcon }[] = [
  { name: "Copy", Icon: Copy },
  { name: "Mail", Icon: Mail },
  { name: "PanelLeft", Icon: PanelLeft },
  { name: "ChevronRight", Icon: ChevronRight },
  { name: "Check", Icon: Check },
  { name: "X", Icon: X },
  { name: "Search", Icon: Search },
  { name: "EyeOff", Icon: EyeOff },
  { name: "ListFilter", Icon: ListFilter },
  { name: "Settings", Icon: Settings },
];

const NAV_ITEMS: { key: string; label: string; Icon: LucideIcon; count?: number }[] = [
  { key: "overview", label: "Overview", Icon: LayoutDashboard },
  { key: "inbox", label: "Inbox", Icon: Inbox, count: 38 },
  { key: "sent", label: "Sent", Icon: Mail },
  { key: "domains", label: "Domains", Icon: Globe, count: 4 },
  { key: "search", label: "Search", Icon: Search },
  { key: "filters", label: "Filters", Icon: ListFilter, count: 2 },
  { key: "settings", label: "Settings", Icon: Settings },
];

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
      <div className="flex flex-col gap-1">
        <Text variant="kicker" level={2} size="xs">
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

function Ink({
  children,
  tone = "foreground",
}: {
  children: ReactNode;
  tone?: "foreground" | "muted";
}) {
  return (
    <Text render={<span className="inline-flex items-center" />} tone={tone}>
      {children}
    </Text>
  );
}

/** Real @haku/ui CopyField composition using Lucide icons instead of Remix. */
function LucideCopyField({
  label,
  value,
  secret = false,
  packStyle,
}: {
  label: string;
  value: string;
  secret?: boolean;
  packStyle: PackStyle;
}) {
  const [revealed, setRevealed] = useState(false);
  const { copied, copy } = useCopy();
  const masked = secret && !revealed;
  const noun = label.toLowerCase();
  const iconProps = {
    strokeWidth: packStyle.strokeWidth,
    strokeLinecap: packStyle.strokeLinecap,
    strokeLinejoin: packStyle.strokeLinejoin,
    nonScalingStroke: packStyle.nonScalingStroke,
  };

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
              {revealed ? <EyeOff {...iconProps} /> : <Eye {...iconProps} />}
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            {copied ? <Check {...iconProps} /> : <Copy {...iconProps} />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

function MatchStatus({ quality }: { quality: MatchQuality }) {
  if (quality === "exact") {
    return (
      <Text size="xs" tone="muted">
        Exact
      </Text>
    );
  }
  if (quality === "minor") {
    return (
      <Text size="xs" tone="warning">
        Close
      </Text>
    );
  }
  return (
    <Text size="xs" tone="destructive">
      Poor match
    </Text>
  );
}

export function VariantPackLucide() {
  const [packStyle, setPackStyle] = useState<PackStyle>(RECOMMENDED);
  const [activeNav, setActiveNav] = useState("inbox");

  const svgProps = {
    strokeWidth: packStyle.strokeWidth,
    strokeLinecap: packStyle.strokeLinecap,
    strokeLinejoin: packStyle.strokeLinejoin,
    nonScalingStroke: packStyle.nonScalingStroke,
  };

  const isRecommended =
    packStyle.strokeWidth === RECOMMENDED.strokeWidth &&
    packStyle.strokeLinecap === RECOMMENDED.strokeLinecap &&
    packStyle.strokeLinejoin === RECOMMENDED.strokeLinejoin &&
    packStyle.nonScalingStroke === RECOMMENDED.nonScalingStroke;

  const isStock =
    packStyle.strokeWidth === STOCK.strokeWidth &&
    packStyle.strokeLinecap === STOCK.strokeLinecap &&
    packStyle.strokeLinejoin === STOCK.strokeLinejoin &&
    packStyle.nonScalingStroke === STOCK.nonScalingStroke;

  const srcCount = MAPPINGS.filter((m) => m.scope === "src").length;
  const previewCount = MAPPINGS.filter((m) => m.scope === "preview").length;
  const minorCount = MAPPINGS.filter((m) => m.quality === "minor").length;
  const weakCount = MAPPINGS.filter((m) => m.quality === "weak").length;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 bg-background px-4 py-8 pb-20 md:px-10">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Lucide</PageHeaderTitle>
            <PageHeaderDescription>
              Round 3 pack evaluation for #210 — lucide-react v1.91.0 against @haku/ui&apos;s
              monochrome, square-corner, CommitMono console.
            </PageHeaderDescription>
          </div>
        </PageHeaderRow>
      </PageHeader>

      {/* 5. Top summary note */}
      <div className="grid grid-cols-1 border border-border bg-card md:grid-cols-2 lg:grid-cols-3">
        <div className="flex flex-col gap-1 border-b border-border p-4 md:border-r">
          <Text variant="kicker" level={2} size="xs">
            Licence
          </Text>
          <Text size="sm">ISC (permissive)</Text>
          <Text size="xs" tone="muted">
            Compatible with Haku&apos;s AGPL-3.0-only package; no attribution wall or commercial
            restrictions.
          </Text>
        </div>

        <div className="flex flex-col gap-1 border-b border-border p-4 lg:border-r">
          <Text variant="kicker" level={2} size="xs">
            Icon count
          </Text>
          <Text size="sm">2,184 unique icons</Text>
          <Text size="xs" tone="muted">
            2,509 ESM modules including 325 aliases in lucide-react v1.91.0. Broad email, DNS, key
            and devops coverage.
          </Text>
        </div>

        <div className="flex flex-col gap-1 border-b border-border p-4 md:border-r lg:border-r-0">
          <Text variant="kicker" level={2} size="xs">
            Coverage gaps
          </Text>
          <Text size="sm">
            0 missing / {MAPPINGS.length} used ({weakCount} weak, {minorCount} softer)
          </Text>
          <Text size="xs" tone="muted">
            Covers all {srcCount} library icons and {previewCount} console icons. Contrast is an
            outlined arc; box icons bake in rx=2 corners.
          </Text>
        </div>

        <div className="flex flex-col gap-1 border-b border-border p-4 lg:border-r lg:border-b-0">
          <Text variant="kicker" level={2} size="xs">
            Sharpness at 16px
          </Text>
          <Text size="sm">Good, not pixel-snapped</Text>
          <Text size="xs" tone="muted">
            24×24 grid scaled 0.667×. Default strokeWidth 2 + round feels soft next to CommitMono;
            1.75 + butt/miter tightens strokes noticeably.
          </Text>
        </div>

        <div className="flex flex-col gap-1 border-b border-border p-4 md:border-r md:border-b-0">
          <Text variant="kicker" level={2} size="xs">
            Tree-shaking &amp; imports
          </Text>
          <Text size="sm">ESM named + subpath</Text>
          <Text size="xs" tone="muted">
            sideEffects: false; import &#123; Copy &#125; from &quot;lucide-react&quot; or
            lucide-react/icons/copy. LucideProvider sets strokeWidth and nonScalingStroke globally.
          </Text>
        </div>

        <div className="flex flex-col gap-1 p-4">
          <Text variant="kicker" level={2} size="xs">
            Verdict for Haku
          </Text>
          <Text size="sm">Strong pragmatic default</Text>
          <Text size="xs" tone="muted">
            Zero gaps and native shadcn ergonomics, at the cost of slightly rounder corners than
            Haku&apos;s square aesthetic. Pairs with AsciiIcon as a quiet inline register, not one
            shared stroke family.
          </Text>
        </div>
      </div>

      {/* 4. Pack options that matter for Haku */}
      <Section
        title="Pack options for Haku"
        description="Lucide exposes strokeWidth, nonScalingStroke (replaces deprecated absoluteStrokeWidth in v1.x), and SVG strokeLinecap / strokeLinejoin. Changing the live controls updates every icon on this page."
      >
        <div className="flex flex-col gap-4 border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <Text size="xs" tone="muted">
                Active setting:
              </Text>
              <Text variant="code" size="xs">
                strokeWidth={packStyle.strokeWidth} · linecap={packStyle.strokeLinecap} · linejoin=
                {packStyle.strokeLinejoin} · nonScaling=
                {packStyle.nonScalingStroke ? "on" : "off"}
              </Text>
              {isRecommended && <Badge variant="outline">Recommended</Badge>}
              {isStock && <Badge variant="outline">Stock</Badge>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={isRecommended ? "default" : "outline"}
                size="xs"
                onClick={() => setPackStyle(RECOMMENDED)}
              >
                Use recommended
              </Button>
              <Button variant="outline" size="xs" onClick={() => setPackStyle(STOCK)}>
                Reset to stock
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex flex-col gap-1.5">
              <Text size="xs" tone="muted">
                Stroke width
              </Text>
              <SegmentedControl
                aria-label="Stroke width"
                value={String(packStyle.strokeWidth)}
                onValueChange={(v) =>
                  setPackStyle((s) => ({ ...s, strokeWidth: Number(v) || 1.75 }))
                }
                options={[
                  { value: "1.25", label: "1.25" },
                  { value: "1.5", label: "1.5" },
                  { value: "1.75", label: "1.75" },
                  { value: "2", label: "2" },
                ]}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Text size="xs" tone="muted">
                Linecap
              </Text>
              <SegmentedControl
                aria-label="Stroke linecap"
                value={packStyle.strokeLinecap}
                onValueChange={(v) =>
                  setPackStyle((s) => ({ ...s, strokeLinecap: v as Linecap }))
                }
                options={[
                  { value: "butt", label: "butt" },
                  { value: "square", label: "square" },
                  { value: "round", label: "round" },
                ]}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Text size="xs" tone="muted">
                Linejoin
              </Text>
              <SegmentedControl
                aria-label="Stroke linejoin"
                value={packStyle.strokeLinejoin}
                onValueChange={(v) =>
                  setPackStyle((s) => ({ ...s, strokeLinejoin: v as Linejoin }))
                }
                options={[
                  { value: "miter", label: "miter" },
                  { value: "round", label: "round" },
                  { value: "bevel", label: "bevel" },
                ]}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Text size="xs" tone="muted">
                Non-scaling stroke
              </Text>
              <SegmentedControl
                aria-label="Non-scaling stroke"
                value={packStyle.nonScalingStroke ? "on" : "off"}
                onValueChange={(v) =>
                  setPackStyle((s) => ({ ...s, nonScalingStroke: v === "on" }))
                }
                options={[
                  { value: "off", label: "off" },
                  { value: "on", label: "on" },
                ]}
              />
            </div>
          </div>
        </div>

        {/* Preset cards side-by-side */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {PRESETS.map((preset) => (
            <div
              key={preset.id}
              className="flex flex-col gap-3 border border-border bg-card p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <Text variant="heading" level={3} size="sm">
                  {preset.label}
                </Text>
                {preset.badge ? (
                  <Badge variant="default">{preset.badge}</Badge>
                ) : (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => setPackStyle(preset.style)}
                  >
                    Apply
                  </Button>
                )}
              </div>
              <Text size="xs" tone="muted">
                {preset.note}
              </Text>

              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <div className="flex items-center justify-between gap-2">
                  <Text size="xs" tone="muted">
                    16px
                  </Text>
                  <div className="flex flex-wrap items-center gap-3">
                    {TUNE_SAMPLE.map(({ name, Icon }) => (
                      <Ink key={name}>
                        <Icon
                          size={16}
                          strokeWidth={preset.style.strokeWidth}
                          strokeLinecap={preset.style.strokeLinecap}
                          strokeLinejoin={preset.style.strokeLinejoin}
                          nonScalingStroke={preset.style.nonScalingStroke}
                        />
                      </Ink>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <Text size="xs" tone="muted">
                    20px
                  </Text>
                  <div className="flex flex-wrap items-center gap-3">
                    {TUNE_SAMPLE.map(({ name, Icon }) => (
                      <Ink key={name}>
                        <Icon
                          size={20}
                          strokeWidth={preset.style.strokeWidth}
                          strokeLinecap={preset.style.strokeLinecap}
                          strokeLinejoin={preset.style.strokeLinejoin}
                          nonScalingStroke={preset.style.nonScalingStroke}
                        />
                      </Ink>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-4 border-t border-border pt-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Ink>
                      <Copy
                        size={16}
                        strokeWidth={preset.style.strokeWidth}
                        strokeLinecap={preset.style.strokeLinecap}
                        strokeLinejoin={preset.style.strokeLinejoin}
                        nonScalingStroke={preset.style.nonScalingStroke}
                      />
                    </Ink>
                    <Text size="xs">Copy record</Text>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Ink>
                      <Search
                        size={16}
                        strokeWidth={preset.style.strokeWidth}
                        strokeLinecap={preset.style.strokeLinecap}
                        strokeLinejoin={preset.style.strokeLinejoin}
                        nonScalingStroke={preset.style.nonScalingStroke}
                      />
                    </Ink>
                    <Text size="xs">Search mail</Text>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Ink>
                      <ChevronRight
                        size={16}
                        strokeWidth={preset.style.strokeWidth}
                        strokeLinecap={preset.style.strokeLinecap}
                        strokeLinejoin={preset.style.strokeLinejoin}
                        nonScalingStroke={preset.style.nonScalingStroke}
                      />
                    </Ink>
                    <Text size="xs">Domains</Text>
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Square-corner honesty callout */}
        <div className="grid grid-cols-1 gap-4 border border-border bg-card p-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="xs">
              What butt + miter sharpens (32px)
            </Text>
            <div className="flex items-center gap-4 py-1">
              {[ChevronRight, Check, X, ListFilter, Plus].map((Icon, idx) => (
                <Ink key={idx}>
                  <Icon
                    size={32}
                    strokeWidth={1.75}
                    strokeLinecap="butt"
                    strokeLinejoin="miter"
                  />
                </Ink>
              ))}
            </div>
            <Text size="xs" tone="muted">
              Open strokes and polyline vertices snap cleanly to crisp corners, echoing CommitMono
              and Haku&apos;s square UI.
            </Text>
          </div>
          <div className="flex flex-col gap-2 border-t border-border pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
            <Text variant="heading" level={3} size="xs">
              What stays rounded in path geometry (32px)
            </Text>
            <div className="flex items-center gap-4 py-1">
              {[Copy, Mail, PanelLeft, Inbox, Trash].map((Icon, idx) => (
                <Ink key={idx}>
                  <Icon
                    size={32}
                    strokeWidth={1.75}
                    strokeLinecap="butt"
                    strokeLinejoin="miter"
                  />
                </Ink>
              ))}
            </div>
            <Text size="xs" tone="muted">
              Box outlines bake rx=&quot;2&quot; and arc curves into the SVG paths. Caps and joins
              cannot square them. Note also LucideProvider does not forward linecap/linejoin yet,
              so a small wrapper or CSS rule is needed.
            </Text>
          </div>
        </div>
      </Section>

      {/* 1. Full Remix -> Lucide mapping table */}
      <Section
        title="Remix to Lucide mapping"
        description={`All ${MAPPINGS.length} Remix icons used in @haku/ui today (${srcCount} in src/components, ${previewCount} in preview-app). Rendered at exact 16px and 20px CSS pixels via Lucide's size prop — not size-4 (18px) or size-5 (22.5px) at Haku's 112.5% root font size.`}
      >
        <div className="border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scope</TableHead>
                <TableHead>Remix icon</TableHead>
                <TableHead>Remix 16px</TableHead>
                <TableHead>Lucide icon</TableHead>
                <TableHead>16px</TableHead>
                <TableHead>20px</TableHead>
                <TableHead>Match</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {MAPPINGS.map((row) => {
                const RemixIcon = row.remixIcon;
                const LucideComp = row.lucideIcon;
                return (
                  <TableRow key={row.remixName}>
                    <TableCell>
                      <Text size="xs" tone={row.scope === "src" ? "foreground" : "muted"}>
                        {row.scope}
                      </Text>
                    </TableCell>
                    <TableCell className="max-w-52 whitespace-normal">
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
                        <RemixIcon size={16} />
                      </Ink>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-0.5">
                        <Text variant="code" size="xs">
                          {row.lucideName}
                        </Text>
                        {row.lucideAlias && (
                          <Text size="xs" tone="muted">
                            alias: {row.lucideAlias}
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
                          <LucideComp size={16} {...svgProps} />
                        </Ink>
                      </span>
                    </TableCell>
                    <TableCell>
                      <span
                        className="inline-flex items-center justify-center border border-border/60 bg-background"
                        style={{ width: 28, height: 28 }}
                      >
                        <Ink>
                          <LucideComp size={20} {...svgProps} />
                        </Ink>
                      </span>
                    </TableCell>
                    <TableCell>
                      <MatchStatus quality={row.quality} />
                    </TableCell>
                    <TableCell className="whitespace-normal">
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

      {/* 2. Lucide next to coverage-ASCII AsciiIcon */}
      <Section
        title="Next to coverage-ASCII AsciiIcon"
        description={`Every @haku/ui icon that already exists in preview-app/ascii-icons/ (${ASCII_OVERLAP.length} icons). Compare the smooth 24×24 vector strokes against the large character-coverage field (hover any AsciiIcon to trigger its motion).`}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ASCII_OVERLAP.map((row) => {
            const LucideComp = row.lucideIcon;
            return (
              <div
                key={row.remixName}
                className="flex flex-col gap-3 border border-border bg-card p-4"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <Text variant="code" size="xs">
                    {row.lucideName}
                  </Text>
                  <Text size="xs" tone="muted">
                    ascii: {row.ascii}
                  </Text>
                </div>

                <div className="flex items-center justify-between gap-4 border-y border-border py-4">
                  <div className="flex flex-col items-center gap-1.5">
                    <Ink>
                      <AsciiIcon name={row.ascii} size={84} />
                    </Ink>
                    <Text size="xs" tone="muted">
                      AsciiIcon 84px
                    </Text>
                  </div>

                  <div className="flex flex-col items-center gap-1.5">
                    <Ink>
                      <AsciiIcon name={row.ascii} size={56} />
                    </Ink>
                    <Text size="xs" tone="muted">
                      56px
                    </Text>
                  </div>

                  <div className="flex flex-col items-center gap-2 border-l border-border pl-4">
                    <div className="flex items-center gap-3">
                      <Ink>
                        <LucideComp size={20} {...svgProps} />
                      </Ink>
                      <Ink>
                        <LucideComp size={16} {...svgProps} />
                      </Ink>
                    </div>
                    <Text size="xs" tone="muted">
                      Lucide 20 / 16
                    </Text>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2">
                    <Ink>
                      <LucideComp size={16} {...svgProps} />
                    </Ink>
                    <Text size="xs">{row.ascii}</Text>
                  </span>
                  <MatchStatus quality={row.quality} />
                </div>
              </div>
            );
          })}
        </div>

        {/* Family pairing test: AsciiIcon hero + Lucide inline actions */}
        <div className="flex flex-col items-center gap-4 border border-border bg-card px-6 py-8 text-center">
          <Ink>
            <AsciiIcon name="mail" size={112} />
          </Ink>
          <div className="flex max-w-md flex-col gap-1">
            <Text variant="heading" level={3} size="md">
              No messages in inbox
            </Text>
            <Text size="xs" tone="muted">
              Pairing check: large AsciiIcon artwork above quiet Lucide inline buttons. They read
              as two distinct registers (ASCII display vs vector utility chrome) rather than one
              shared stroke language.
            </Text>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button>
              <Plus {...svgProps} />
              Add mail account
            </Button>
            <Button variant="outline">
              <RefreshCw {...svgProps} />
              Refresh
            </Button>
          </div>
        </div>
      </Section>

      {/* 3. In context with real @haku/ui components */}
      <Section
        title="In context with @haku/ui"
        description="Real @haku/ui controls inherit currentColor and scale child SVGs with svg-4 (18px) and svg-3 (13.5px). Switch light/dark in the top-right bar to check both themes."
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
                  <Copy {...svgProps} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Refresh">
                  <RefreshCw {...svgProps} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Filter">
                  <ListFilter {...svgProps} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Search">
                  <Search {...svgProps} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Toggle sidebar">
                  <PanelLeft {...svgProps} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Settings">
                  <Settings {...svgProps} />
                </Button>
                <Button variant="destructive" size="icon" aria-label="Delete">
                  <Trash {...svgProps} />
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <Text size="xs" tone="muted">
                Icon button size ladder: icon-xs (svg-3 = 13.5px), icon-sm, icon, icon-lg
              </Text>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="icon-xs" aria-label="Copy xs">
                  <Copy {...svgProps} />
                </Button>
                <Button variant="outline" size="icon-sm" aria-label="Copy sm">
                  <Copy {...svgProps} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Copy default">
                  <Copy {...svgProps} />
                </Button>
                <Button variant="outline" size="icon-lg" aria-label="Copy lg">
                  <Copy {...svgProps} />
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t border-border pt-3">
              <Text size="xs" tone="muted">
                Icon + CommitMono label (one primary action, outline secondaries)
              </Text>
              <div className="flex flex-wrap items-center gap-2">
                <Button>
                  <Plus {...svgProps} />
                  Add domain
                </Button>
                <Button variant="outline">
                  <RefreshCw {...svgProps} />
                  Verify DNS
                </Button>
                <Button variant="outline">
                  <ListFilter {...svgProps} />
                  Filter
                </Button>
                <Button variant="destructive">
                  <Trash {...svgProps} />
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

            <LucideCopyField
              label="SPF record (Lucide)"
              value="v=spf1 include:_spf.haku.email ~all"
              packStyle={packStyle}
            />

            <LucideCopyField
              label="SMTP password (Lucide, secret)"
              value="hk_live_9f8a7c6b5d4e3f2a1b0c9d8e7f6a5b4c"
              secret
              packStyle={packStyle}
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
            Sidebar nav — click any row to move the active state and › caret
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
                      <PanelLeft {...svgProps} />
                    </Button>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-between px-2"
                    aria-label="Switch instance"
                  >
                    <span>prod-eu-1</span>
                    <ChevronsUpDown {...svgProps} />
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
                            <Icon {...svgProps} />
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
                        <ChevronRight size={16} {...svgProps} />
                      </Ink>
                      <Text size="xs" className="capitalize">
                        {activeNav}
                      </Text>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="icon-sm" aria-label="Refresh view">
                        <RefreshCw {...svgProps} />
                      </Button>
                      <Button variant="outline" size="icon-sm" aria-label="More actions">
                        <EllipsisVertical {...svgProps} />
                      </Button>
                    </div>
                  </div>
                  <Text size="xs" tone="muted">
                    Active row uses Haku&apos;s SidebarMenuButton styling (svg-4 = 18px) with
                    currentColor. Lucide strokes hold even weight across active and resting rows in
                    both dark and light themes.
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
