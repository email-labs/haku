// PROTOTYPE (#210) round 3, pack candidate: Material Symbols Sharp (@material-symbols/svg-400, Apache-2.0).
// Throwaway evaluation page: no tests, no abstractions.
import { useState, type ReactNode, type SVGProps } from "react";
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
import addSharpRaw from "@material-symbols/svg-400/sharp/add.svg?raw";
import checkSharpRaw from "@material-symbols/svg-400/sharp/check.svg?raw";
import closeSharpRaw from "@material-symbols/svg-400/sharp/close.svg?raw";
import contentCopySharpFillRaw from "@material-symbols/svg-400/sharp/content_copy-fill.svg?raw";
import contentCopySharpRaw from "@material-symbols/svg-400/sharp/content_copy.svg?raw";
import contrastSharpRaw from "@material-symbols/svg-400/sharp/contrast.svg?raw";
import dashboardSharpFillRaw from "@material-symbols/svg-400/sharp/dashboard-fill.svg?raw";
import dashboardSharpRaw from "@material-symbols/svg-400/sharp/dashboard.svg?raw";
import deleteSharpFillRaw from "@material-symbols/svg-400/sharp/delete-fill.svg?raw";
import deleteSharpRaw from "@material-symbols/svg-400/sharp/delete.svg?raw";
import dockToRightSharpFillRaw from "@material-symbols/svg-400/sharp/dock_to_right-fill.svg?raw";
import dockToRightSharpRaw from "@material-symbols/svg-400/sharp/dock_to_right.svg?raw";
import filterListSharpRaw from "@material-symbols/svg-400/sharp/filter_list.svg?raw";
import inboxSharpFillRaw from "@material-symbols/svg-400/sharp/inbox-fill.svg?raw";
import inboxSharpRaw from "@material-symbols/svg-400/sharp/inbox.svg?raw";
import keyboardArrowDownSharpRaw from "@material-symbols/svg-400/sharp/keyboard_arrow_down.svg?raw";
import keyboardArrowLeftSharpRaw from "@material-symbols/svg-400/sharp/keyboard_arrow_left.svg?raw";
import keyboardArrowRightSharpRaw from "@material-symbols/svg-400/sharp/keyboard_arrow_right.svg?raw";
import keyboardArrowUpSharpRaw from "@material-symbols/svg-400/sharp/keyboard_arrow_up.svg?raw";
import languageSharpRaw from "@material-symbols/svg-400/sharp/language.svg?raw";
import mailSharpFillRaw from "@material-symbols/svg-400/sharp/mail-fill.svg?raw";
import mailSharpRaw from "@material-symbols/svg-400/sharp/mail.svg?raw";
import moreHorizSharpRaw from "@material-symbols/svg-400/sharp/more_horiz.svg?raw";
import moreVertSharpRaw from "@material-symbols/svg-400/sharp/more_vert.svg?raw";
import refreshSharpRaw from "@material-symbols/svg-400/sharp/refresh.svg?raw";
import searchSharpRaw from "@material-symbols/svg-400/sharp/search.svg?raw";
import settingsSharpFillRaw from "@material-symbols/svg-400/sharp/settings-fill.svg?raw";
import settingsSharpRaw from "@material-symbols/svg-400/sharp/settings.svg?raw";
import sideNavigationSharpRaw from "@material-symbols/svg-400/sharp/side_navigation.svg?raw";
import speedSharpFillRaw from "@material-symbols/svg-400/sharp/speed-fill.svg?raw";
import speedSharpRaw from "@material-symbols/svg-400/sharp/speed.svg?raw";
import unfoldMoreSharpRaw from "@material-symbols/svg-400/sharp/unfold_more.svg?raw";
import visibilityOffSharpFillRaw from "@material-symbols/svg-400/sharp/visibility_off-fill.svg?raw";
import visibilityOffSharpRaw from "@material-symbols/svg-400/sharp/visibility_off.svg?raw";
import visibilitySharpFillRaw from "@material-symbols/svg-400/sharp/visibility-fill.svg?raw";
import visibilitySharpRaw from "@material-symbols/svg-400/sharp/visibility.svg?raw";
// Outlined & Rounded siblings (from the same @material-symbols/svg-400 package) for corner geometry comparison
import contentCopyOutlinedRaw from "@material-symbols/svg-400/outlined/content_copy.svg?raw";
import contentCopyRoundedRaw from "@material-symbols/svg-400/rounded/content_copy.svg?raw";
import deleteOutlinedRaw from "@material-symbols/svg-400/outlined/delete.svg?raw";
import deleteRoundedRaw from "@material-symbols/svg-400/rounded/delete.svg?raw";
import dockToRightOutlinedRaw from "@material-symbols/svg-400/outlined/dock_to_right.svg?raw";
import dockToRightRoundedRaw from "@material-symbols/svg-400/rounded/dock_to_right.svg?raw";
import inboxOutlinedRaw from "@material-symbols/svg-400/outlined/inbox.svg?raw";
import inboxRoundedRaw from "@material-symbols/svg-400/rounded/inbox.svg?raw";
import mailOutlinedRaw from "@material-symbols/svg-400/outlined/mail.svg?raw";
import mailRoundedRaw from "@material-symbols/svg-400/rounded/mail.svg?raw";
import settingsOutlinedRaw from "@material-symbols/svg-400/outlined/settings.svg?raw";
import settingsRoundedRaw from "@material-symbols/svg-400/rounded/settings.svg?raw";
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

type FillMode = "outline" | "fill";
type MatchQuality = "exact" | "close";

type SharpGlyph = {
  outline: string;
  fill: string;
  hasDistinctFill: boolean;
};

function extractPath(rawSvg: string): string {
  return /\bd="([^"]+)"/.exec(rawSvg)?.[1] ?? "";
}

function glyph(outlineRaw: string, fillRaw?: string): SharpGlyph {
  const outline = extractPath(outlineRaw);
  const fill = fillRaw ? extractPath(fillRaw) : outline;
  return {
    outline,
    fill,
    hasDistinctFill: fill !== outline,
  };
}

const GLYPHS = {
  add: glyph(addSharpRaw),
  check: glyph(checkSharpRaw),
  close: glyph(closeSharpRaw),
  content_copy: glyph(contentCopySharpRaw, contentCopySharpFillRaw),
  contrast: glyph(contrastSharpRaw),
  dashboard: glyph(dashboardSharpRaw, dashboardSharpFillRaw),
  delete: glyph(deleteSharpRaw, deleteSharpFillRaw),
  dock_to_right: glyph(dockToRightSharpRaw, dockToRightSharpFillRaw),
  filter_list: glyph(filterListSharpRaw),
  inbox: glyph(inboxSharpRaw, inboxSharpFillRaw),
  keyboard_arrow_down: glyph(keyboardArrowDownSharpRaw),
  keyboard_arrow_left: glyph(keyboardArrowLeftSharpRaw),
  keyboard_arrow_right: glyph(keyboardArrowRightSharpRaw),
  keyboard_arrow_up: glyph(keyboardArrowUpSharpRaw),
  language: glyph(languageSharpRaw),
  mail: glyph(mailSharpRaw, mailSharpFillRaw),
  more_horiz: glyph(moreHorizSharpRaw),
  more_vert: glyph(moreVertSharpRaw),
  refresh: glyph(refreshSharpRaw),
  search: glyph(searchSharpRaw),
  settings: glyph(settingsSharpRaw, settingsSharpFillRaw),
  side_navigation: glyph(sideNavigationSharpRaw),
  speed: glyph(speedSharpRaw, speedSharpFillRaw),
  unfold_more: glyph(unfoldMoreSharpRaw),
  visibility: glyph(visibilitySharpRaw, visibilitySharpFillRaw),
  visibility_off: glyph(visibilityOffSharpRaw, visibilityOffSharpFillRaw),
} as const;

type GlyphName = keyof typeof GLYPHS;

/**
 * Minimal inline SVG renderer for @material-symbols/svg-400 raw paths.
 * When `size` is passed, renders exact CSS px (unaffected by the 112.5% root font size).
 * When `size` is omitted, lets @haku/ui `svg-4` / `svg-3` utility classes control dimensions.
 */
function MatIcon({
  name,
  mode = "outline",
  size,
  pathOverride,
  ...props
}: {
  name: GlyphName;
  mode?: FillMode;
  size?: number;
  pathOverride?: string;
} & Omit<SVGProps<SVGSVGElement>, "width" | "height" | "viewBox" | "fill">) {
  const entry = GLYPHS[name];
  const d = pathOverride ?? (mode === "fill" ? entry.fill : entry.outline);
  const sizeProps =
    size !== undefined ? { width: size, height: size, style: { width: size, height: size } } : {};
  return (
    <svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true" {...sizeProps} {...props}>
      <path d={d} />
    </svg>
  );
}

type IconRow = {
  remixName: string;
  Remix: RemixiconComponentType;
  matName: GlyphName;
  usedIn: string;
  scope: "library" | "preview";
  quality: MatchQuality;
  note?: string;
};

const ICON_ROWS: IconRow[] = [
  // packages/ui/src/components (all 12 library Remix icons)
  {
    remixName: "RiArrowDownSLine",
    Remix: RiArrowDownSLine,
    matName: "keyboard_arrow_down",
    usedIn: "select, combobox",
    scope: "library",
    quality: "exact",
    note: "Square bevel ends; identical in outline and fill",
  },
  {
    remixName: "RiArrowLeftSLine",
    Remix: RiArrowLeftSLine,
    matName: "keyboard_arrow_left",
    usedIn: "pagination",
    scope: "library",
    quality: "exact",
    note: "Byte-identical to chevron_left",
  },
  {
    remixName: "RiArrowRightSLine",
    Remix: RiArrowRightSLine,
    matName: "keyboard_arrow_right",
    usedIn: "breadcrumb, dropdown-menu, pagination",
    scope: "library",
    quality: "exact",
    note: "Byte-identical to chevron_right",
  },
  {
    remixName: "RiArrowUpSLine",
    Remix: RiArrowUpSLine,
    matName: "keyboard_arrow_up",
    usedIn: "select",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiCheckLine",
    Remix: RiCheckLine,
    matName: "check",
    usedIn: "code-block, combobox, command, copy-field, dropdown-menu, select",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiCloseLine",
    Remix: RiCloseLine,
    matName: "close",
    usedIn: "combobox, dialog, sheet",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiEyeLine",
    Remix: RiEyeLine,
    matName: "visibility",
    usedIn: "copy-field",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiEyeOffLine",
    Remix: RiEyeOffLine,
    matName: "visibility_off",
    usedIn: "copy-field",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiFileCopyLine",
    Remix: RiFileCopyLine,
    matName: "content_copy",
    usedIn: "code-block, copy-field",
    scope: "library",
    quality: "exact",
    note: "True 90° stacked sheets; 1.0px exact edges at 16px",
  },
  {
    remixName: "RiMoreLine",
    Remix: RiMoreLine,
    matName: "more_horiz",
    usedIn: "breadcrumb",
    scope: "library",
    quality: "exact",
    note: "Dots stay circular even in Sharp",
  },
  {
    remixName: "RiSearchLine",
    Remix: RiSearchLine,
    matName: "search",
    usedIn: "command",
    scope: "library",
    quality: "exact",
    note: "Flat square-cut handle terminal",
  },
  {
    remixName: "RiSideBarLine",
    Remix: RiSideBarLine,
    matName: "dock_to_right",
    usedIn: "sidebar",
    scope: "library",
    quality: "exact",
    note: "Left rail + main pane with 0px corners (awkward name; fill shades left rail)",
  },

  // packages/ui/preview-app (12 additional console / gallery / shell icons)
  {
    remixName: "RiAddLine",
    Remix: RiAddLine,
    matName: "add",
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiContrast2Line",
    Remix: RiContrast2Line,
    matName: "contrast",
    usedIn: "preview-app/main (theme toggle)",
    scope: "preview",
    quality: "exact",
    note: "Solid half-filled circle out of the box",
  },
  {
    remixName: "RiDashboardLine",
    Remix: RiDashboardLine,
    matName: "speed",
    usedIn: "console-demo",
    scope: "preview",
    quality: "exact",
    note: "Matches Remix gauge; `dashboard` is a 4-tile square bento alternative",
  },
  {
    remixName: "RiDeleteBinLine",
    Remix: RiDeleteBinLine,
    matName: "delete",
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
    note: "Crisp 90° bin, lid, and inner vertical slits",
  },
  {
    remixName: "RiExpandUpDownLine",
    Remix: RiExpandUpDownLine,
    matName: "unfold_more",
    usedIn: "console-demo",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiFilter3Line",
    Remix: RiFilter3Line,
    matName: "filter_list",
    usedIn: "console-demo",
    scope: "preview",
    quality: "exact",
    note: "Exact 3-bar descending stack with square bar ends (`filter_alt` for funnel)",
  },
  {
    remixName: "RiGlobalLine",
    Remix: RiGlobalLine,
    matName: "language",
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
    note: "Wireframe meridian globe (`globe` uses continents instead)",
  },
  {
    remixName: "RiInboxLine",
    Remix: RiInboxLine,
    matName: "inbox",
    usedIn: "console-demo",
    scope: "preview",
    quality: "exact",
    note: "0px square outer frame aligned to integer pixels at 16px",
  },
  {
    remixName: "RiMailLine",
    Remix: RiMailLine,
    matName: "mail",
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
    note: "Zero corner radius; razor-sharp envelope miter",
  },
  {
    remixName: "RiMore2Line",
    Remix: RiMore2Line,
    matName: "more_vert",
    usedIn: "components-gallery",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiRefreshLine",
    Remix: RiRefreshLine,
    matName: "refresh",
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiSettings3Line",
    Remix: RiSettings3Line,
    matName: "settings",
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
    note: "Flat-toothed 8-tooth gear; busy at 16px but clean at 18–20px",
  },
];

const FAMILY_PAIRS: {
  label: string;
  ascii: AsciiIconName;
  matName: GlyphName;
}[] = [
  { label: "mail", ascii: "mail", matName: "mail" },
  { label: "inbox", ascii: "inbox", matName: "inbox" },
  { label: "globe", ascii: "globe", matName: "language" },
  { label: "search", ascii: "search", matName: "search" },
  { label: "delete", ascii: "trash", matName: "delete" },
  { label: "settings", ascii: "settings", matName: "settings" },
  { label: "check", ascii: "check", matName: "check" },
  { label: "close", ascii: "close", matName: "close" },
  { label: "more", ascii: "more", matName: "more_horiz" },
];

const OUTLINE_VS_FILL_ICONS: GlyphName[] = [
  "content_copy",
  "mail",
  "inbox",
  "dock_to_right",
  "delete",
  "settings",
  "visibility",
  "speed",
];

const CORNER_COMPARISON: {
  name: GlyphName;
  sharp: string;
  outlined: string;
  rounded: string;
}[] = [
  {
    name: "mail",
    sharp: extractPath(mailSharpRaw),
    outlined: extractPath(mailOutlinedRaw),
    rounded: extractPath(mailRoundedRaw),
  },
  {
    name: "inbox",
    sharp: extractPath(inboxSharpRaw),
    outlined: extractPath(inboxOutlinedRaw),
    rounded: extractPath(inboxRoundedRaw),
  },
  {
    name: "content_copy",
    sharp: extractPath(contentCopySharpRaw),
    outlined: extractPath(contentCopyOutlinedRaw),
    rounded: extractPath(contentCopyRoundedRaw),
  },
  {
    name: "dock_to_right",
    sharp: extractPath(dockToRightSharpRaw),
    outlined: extractPath(dockToRightOutlinedRaw),
    rounded: extractPath(dockToRightRoundedRaw),
  },
  {
    name: "delete",
    sharp: extractPath(deleteSharpRaw),
    outlined: extractPath(deleteOutlinedRaw),
    rounded: extractPath(deleteRoundedRaw),
  },
  {
    name: "settings",
    sharp: extractPath(settingsSharpRaw),
    outlined: extractPath(settingsOutlinedRaw),
    rounded: extractPath(settingsRoundedRaw),
  },
];

const NAV_ITEMS: { key: string; label: string; icon: GlyphName; count?: number }[] = [
  { key: "overview", label: "Overview", icon: "speed" },
  { key: "inbox", label: "Inbox", icon: "inbox", count: 38 },
  { key: "mail", label: "Mail accounts", icon: "mail", count: 12 },
  { key: "domains", label: "Domains", icon: "language", count: 4 },
  { key: "filters", label: "Filters", icon: "filter_list", count: 2 },
  { key: "settings", label: "Settings", icon: "settings" },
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

function QualityBadge({ quality }: { quality: MatchQuality }) {
  if (quality === "exact") {
    return (
      <Text size="xs" tone="muted">
        Exact
      </Text>
    );
  }
  return (
    <Badge variant="outline">
      <Text size="xs" tone="warning">
        Close
      </Text>
    </Badge>
  );
}

/** Exact CopyField markup from @haku/ui/components/copy-field, swapping only the 4 icons to Material Symbols Sharp. */
function MaterialSharpCopyField({
  label,
  value,
  secret = false,
  mode,
}: {
  label: string;
  value: string;
  secret?: boolean;
  mode: FillMode;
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
              {revealed ? (
                <MatIcon name="visibility_off" mode={mode} />
              ) : (
                <MatIcon name="visibility" mode={mode} />
              )}
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            {copied ? (
              <MatIcon name="check" mode={mode} />
            ) : (
              <MatIcon name="content_copy" mode={mode} />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

export function VariantPackMaterialSharp() {
  const [fillMode, setFillMode] = useState<FillMode>("outline");
  const [activeNav, setActiveNav] = useState("inbox");
  const [activeRowStyle, setActiveRowStyle] = useState<FillMode>("outline");

  const libraryRows = ICON_ROWS.filter((r) => r.scope === "library");
  const previewRows = ICON_ROWS.filter((r) => r.scope === "preview");

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 bg-background px-4 py-8 pb-16 md:px-10">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Material Symbols Sharp</PageHeaderTitle>
            <PageHeaderDescription>
              Round 3 candidate pack for #210: @material-symbols/svg-400 v0.51.0 (sharp/) evaluated
              against Haku&apos;s Remix Icon usage, coverage-ASCII icons, and live @haku/ui
              controls.
            </PageHeaderDescription>
          </div>
          <Badge variant="outline">Apache-2.0 · 3,949 icons · 0px corners</Badge>
        </PageHeaderRow>
      </PageHeader>

      {/* 5. Top evaluation note */}
      <Section title="Summary and verdict">
        <div className="grid grid-cols-1 gap-4 border border-border bg-card p-4 md:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <Text variant="heading" level={3} size="xs">
              Licence and size
            </Text>
            <Text size="xs" tone="muted">
              Apache-2.0 licence. 3,949 unique icons in sharp/ × 2 fill states (outline + -fill =
              7,898 SVGs) on a 960×960 viewBox (opsz 48, weight 400). Sibling packages cover weights
              100–700; only svg-400 is installed here.
            </Text>
          </div>
          <div className="flex flex-col gap-1.5">
            <Text variant="heading" level={3} size="xs">
              Coverage gaps
            </Text>
            <Text size="xs" tone="muted">
              12/12 library icons and 12/12 console/playground icons mapped cleanly (0 missing, 0
              poor matches). Minor quirks: sidebar left-rail is named dock_to_right, wireframe globe
              is language, and more_horiz dots stay circular.
            </Text>
          </div>
          <div className="flex flex-col gap-1.5">
            <Text variant="heading" level={3} size="xs">
              Sharpness at 16px
            </Text>
            <Text size="xs" tone="muted">
              60u / 960u = 1/16, so strokes land at an exact 1.0px at 16px (1.125px at 18px / 1rem,
              1.25px at 20px). Outer frames on inbox, content_copy and dock_to_right hit exact
              integer pixels at 16px with true 90° square corners.
            </Text>
          </div>
          <div className="flex flex-col gap-1.5">
            <Text variant="heading" level={3} size="xs">
              Tree-shaking and imports
            </Text>
            <Text size="xs" tone="muted">
              Ships raw static .svg files, not React components. Raw SVGs omit fill=&quot;currentColor&quot;
              and hardcode width/height=&quot;48&quot;, so @haku/ui needs a tiny &lt;Icon&gt; wrapper
              or build-time path extraction (as done here via Vite ?raw). Per-file imports guarantee
              100% dead-code elimination (~24 paths = ~6 KB).
            </Text>
          </div>
          <div className="flex flex-col gap-1.5 md:col-span-2">
            <Text variant="heading" level={3} size="xs">
              Verdict for Haku
            </Text>
            <Text size="xs">
              Strongest vector candidate for Haku&apos;s square-corner design system. Unlike Tabler,
              Lucide and Phosphor, Material Symbols Sharp commits to true 0px corners and mitered
              stroke ends that match --radius: 0, 1px borders and CommitMono. Coverage is exhaustive
              for console and future webmail under Apache-2.0, and svg-400 hits a crisp 1.0px stroke
              at 16px. Recommend adopting svg-400 sharp/ (outline default) behind a thin internal
              @haku/ui icon map that injects fill=&quot;currentColor&quot;.
            </Text>
          </div>
        </div>
      </Section>

      {/* 1. Remix -> Material Symbols Sharp mapping table */}
      <Section title="Remix Icon mapping (exact 16px and 20px)">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Text size="xs" tone="muted">
            All 12 icons in packages/ui/src plus 12 additional icons in preview-app (24 total).
            Rendered at exact CSS px (16px and 20px), independent of the 112.5% (18px) root font
            size.
          </Text>
          <div className="flex items-center gap-2">
            <Text size="xs" tone="muted">
              Variant:
            </Text>
            <SegmentedControl
              aria-label="Preview variant for mapping table"
              value={fillMode}
              onValueChange={(v) => setFillMode(v as FillMode)}
              options={[
                { value: "outline", label: "outline" },
                { value: "fill", label: "-fill" },
              ]}
            />
          </div>
        </div>

        <div className="border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Remix icon</TableHead>
                <TableHead>Material Symbols Sharp</TableHead>
                <TableHead>Match</TableHead>
                <TableHead className="text-center">Remix 16px</TableHead>
                <TableHead className="text-center">Sharp 16px</TableHead>
                <TableHead className="text-center">Sharp 20px</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableCell colSpan={6}>
                  <Text variant="kicker" level={3} size="xs">
                    @haku/ui library components — packages/ui/src (12 icons)
                  </Text>
                </TableCell>
              </TableRow>
              {libraryRows.map((row) => {
                const Remix = row.Remix;
                const hasFill = GLYPHS[row.matName].hasDistinctFill;
                return (
                  <TableRow key={row.remixName}>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-col gap-0.5">
                        <Text variant="code" size="xs">
                          {row.remixName}
                        </Text>
                        <Text size="xs" tone="muted">
                          {row.usedIn}
                        </Text>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Text variant="code" size="xs">
                            {row.matName}
                            {fillMode === "fill" && hasFill ? "-fill" : ""}
                          </Text>
                          {hasFill && (
                            <Text size="xs" tone="muted">
                              (outline + fill)
                            </Text>
                          )}
                        </div>
                        {row.note && (
                          <Text size="xs" tone="muted">
                            {row.note}
                          </Text>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <QualityBadge quality={row.quality} />
                    </TableCell>
                    <TableCell className="text-center">
                      <Ink tone="muted">
                        <Remix size={16} />
                      </Ink>
                    </TableCell>
                    <TableCell className="text-center">
                      <Ink>
                        <MatIcon name={row.matName} mode={fillMode} size={16} />
                      </Ink>
                    </TableCell>
                    <TableCell className="text-center">
                      <Ink>
                        <MatIcon name={row.matName} mode={fillMode} size={20} />
                      </Ink>
                    </TableCell>
                  </TableRow>
                );
              })}

              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableCell colSpan={6}>
                  <Text variant="kicker" level={3} size="xs">
                    Console demo and playground — packages/ui/preview-app (12 additional icons)
                  </Text>
                </TableCell>
              </TableRow>
              {previewRows.map((row) => {
                const Remix = row.Remix;
                const hasFill = GLYPHS[row.matName].hasDistinctFill;
                return (
                  <TableRow key={row.remixName}>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-col gap-0.5">
                        <Text variant="code" size="xs">
                          {row.remixName}
                        </Text>
                        <Text size="xs" tone="muted">
                          {row.usedIn}
                        </Text>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Text variant="code" size="xs">
                            {row.matName}
                            {fillMode === "fill" && hasFill ? "-fill" : ""}
                          </Text>
                          {hasFill && (
                            <Text size="xs" tone="muted">
                              (outline + fill)
                            </Text>
                          )}
                        </div>
                        {row.note && (
                          <Text size="xs" tone="muted">
                            {row.note}
                          </Text>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <QualityBadge quality={row.quality} />
                    </TableCell>
                    <TableCell className="text-center">
                      <Ink tone="muted">
                        <Remix size={16} />
                      </Ink>
                    </TableCell>
                    <TableCell className="text-center">
                      <Ink>
                        <MatIcon name={row.matName} mode={fillMode} size={16} />
                      </Ink>
                    </TableCell>
                    <TableCell className="text-center">
                      <Ink>
                        <MatIcon name={row.matName} mode={fillMode} size={20} />
                      </Ink>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Section>

      {/* 2. Side-by-side with large coverage-ASCII AsciiIcon */}
      <Section title="Beside coverage-ASCII AsciiIcon (family check)">
        <Text size="xs" tone="muted">
          Every icon in the current usage set that also exists in packages/ui/preview-app/ascii-icons
          (9 icons). Large AsciiIcon (84px, hoverable) paired with Material Symbols Sharp (
          {fillMode}) at exact 20px and 16px.
        </Text>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FAMILY_PAIRS.map(({ label, ascii, matName }) => (
            <div
              key={label}
              className="flex items-center justify-between gap-4 border border-border bg-card p-4"
            >
              <div className="flex items-center gap-4">
                <Ink>
                  <AsciiIcon name={ascii} size={84} />
                </Ink>
                <div className="flex flex-col gap-1">
                  <Text size="xs">{label}</Text>
                  <Text variant="code" size="xs" tone="muted">
                    {matName}
                  </Text>
                </div>
              </div>
              <div className="flex flex-col items-end gap-3 border-l border-border pl-4">
                <div className="flex items-center gap-2">
                  <Text size="xs" tone="muted">
                    20px
                  </Text>
                  <Ink>
                    <MatIcon name={matName} mode={fillMode} size={20} />
                  </Ink>
                </div>
                <div className="flex items-center gap-2">
                  <Text size="xs" tone="muted">
                    16px
                  </Text>
                  <Ink>
                    <MatIcon name={matName} mode={fillMode} size={16} />
                  </Ink>
                </div>
              </div>
            </div>
          ))}
        </div>
        <Text size="xs" tone="muted">
          Read: AsciiIcon builds hard rectilinear silhouettes out of CommitMono cells. Because
          Material Symbols Sharp uses true 90° outer corners and flat stroke ends (mail, inbox,
          delete), it shares the same architectural posture rather than fighting it with soft pill
          corners. They read cleanly as a two-tier system: AsciiIcon for hero and empty-state art,
          Material Symbols Sharp for 16–20px chrome.
        </Text>
      </Section>

      {/* 3. In context with real @haku/ui components */}
      <Section title="In context with @haku/ui components">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Outline icon buttons & actions */}
          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="xs">
              Outline icon buttons and actions
            </Text>
            <Text size="xs" tone="muted">
              Real @haku/ui Button controls (svg-4 sizes icons to 1rem = 18px at 112.5% root;
              icon-xs uses svg-3 = 13.5px).
            </Text>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="icon" aria-label="Refresh">
                <MatIcon name="refresh" mode={fillMode} />
              </Button>
              <Button variant="outline" size="icon" aria-label="Search">
                <MatIcon name="search" mode={fillMode} />
              </Button>
              <Button variant="outline" size="icon" aria-label="Filter">
                <MatIcon name="filter_list" mode={fillMode} />
              </Button>
              <Button variant="outline" size="icon" aria-label="Copy">
                <MatIcon name="content_copy" mode={fillMode} />
              </Button>
              <Button variant="outline" size="icon" aria-label="Settings">
                <MatIcon name="settings" mode={fillMode} />
              </Button>
              <Button variant="destructive" size="icon" aria-label="Delete">
                <MatIcon name="delete" mode={fillMode} />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="default">
                <MatIcon name="add" mode={fillMode} data-icon="inline-start" />
                Add domain
              </Button>
              <Button variant="outline" size="default">
                <MatIcon name="refresh" mode={fillMode} data-icon="inline-start" />
                Verify DNS
              </Button>
              <Button variant="outline" size="icon-sm" aria-label="More options">
                <MatIcon name="more_vert" mode={fillMode} />
              </Button>
              <Button variant="outline" size="icon-xs" aria-label="Close">
                <MatIcon name="close" mode={fillMode} />
              </Button>
            </div>
          </div>

          {/* CopyField (Material Symbols Sharp vs current Remix) */}
          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="xs">
              CopyField (Material Symbols Sharp vs current Remix)
            </Text>
            <MaterialSharpCopyField
              label="SMTP host (Material Sharp)"
              value="smtp.eu-central.haku.email"
              mode={fillMode}
            />
            <MaterialSharpCopyField
              label="API key (Material Sharp, secret)"
              value="haku_live_9f4a2e8c1d7b6035a8c4e1f2"
              secret
              mode={fillMode}
            />
            <div className="border-t border-border pt-3">
              <CopyField
                label="API key (current Remix CopyField)"
                value="haku_live_9f4a2e8c1d7b6035a8c4e1f2"
                secret
              />
            </div>
          </div>
        </div>

        {/* Real Sidebar nav with one active row */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Text variant="heading" level={3} size="xs">
              Sidebar navigation (click any row)
            </Text>
            <div className="flex items-center gap-2">
              <Text size="xs" tone="muted">
                Active row icon:
              </Text>
              <SegmentedControl
                aria-label="Active sidebar row icon style"
                value={activeRowStyle}
                onValueChange={(v) => setActiveRowStyle(v as FillMode)}
                options={[
                  { value: "outline", label: "outline" },
                  { value: "fill", label: "-fill" },
                ]}
              />
            </div>
          </div>

          <div className="relative h-96 transform-gpu overflow-hidden border border-border">
            <Text render={<SidebarProvider className="h-full min-h-0" />} size="sm">
              <Sidebar className="absolute! h-full!">
                <SidebarHeader className="p-4">
                  <div className="flex items-center justify-between px-2 pt-1">
                    <span className="font-bold">haku.</span>
                    <Ink tone="muted">
                      <MatIcon name="unfold_more" size={16} />
                    </Ink>
                  </div>
                </SidebarHeader>
                <SidebarContent className="px-2">
                  <SidebarGroup>
                    <SidebarGroupLabel>Instance</SidebarGroupLabel>
                    <SidebarMenu>
                      {NAV_ITEMS.map(({ key, label, icon, count }) => {
                        const isActive = activeNav === key;
                        const rowMode: FillMode = isActive ? activeRowStyle : "outline";
                        return (
                          <SidebarMenuItem key={key}>
                            <SidebarMenuButton
                              isActive={isActive}
                              onClick={() => setActiveNav(key)}
                            >
                              <MatIcon name={icon} mode={rowMode} />
                              <span>{label}</span>
                            </SidebarMenuButton>
                            {count !== undefined && <SidebarMenuBadge>{count}</SidebarMenuBadge>}
                          </SidebarMenuItem>
                        );
                      })}
                    </SidebarMenu>
                  </SidebarGroup>
                </SidebarContent>
              </Sidebar>
              <SidebarInset className="min-w-0">
                <div className="flex h-12 items-center gap-3 border-b border-border px-4">
                  <Button variant="outline" size="icon-sm" aria-label="Toggle sidebar">
                    <MatIcon name="dock_to_right" mode={fillMode} />
                  </Button>
                  <Text size="xs" tone="muted">
                    prod-eu
                  </Text>
                  <Ink tone="muted">
                    <MatIcon name="keyboard_arrow_right" size={16} />
                  </Ink>
                  <Text size="xs">
                    {NAV_ITEMS.find((n) => n.key === activeNav)?.label ?? "Inbox"}
                  </Text>
                </div>
                <div className="flex flex-col gap-2 p-4">
                  <Text size="xs" tone="muted">
                    Active row uses Haku&apos;s › caret and sidebar-accent fill. Switching the
                    active icon to -fill works cleanly on Inbox, Mail accounts, Overview and
                    Settings, while stroke-only icons (Domains, Filters) stay unchanged — so keeping
                    outline everywhere is more consistent across all rows.
                  </Text>
                </div>
              </SidebarInset>
            </Text>
          </div>
        </div>
      </Section>

      {/* 4. Pack options: outline vs fill, square corner proof, weights & stroke mechanics */}
      <Section title="Pack options: outline vs fill, square corners, weight">
        {/* 4A. Outline vs fill table */}
        <div className="border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Style</TableHead>
                <TableHead>Stroke at 16px</TableHead>
                <TableHead>16px strip</TableHead>
                <TableHead>20px strip</TableHead>
                <TableHead>Fit for Haku</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="bg-muted/50 hover:bg-muted/60">
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Text variant="code" size="xs">
                      outline
                    </Text>
                    <Badge variant="outline">Recommended</Badge>
                  </div>
                </TableCell>
                <TableCell>
                  <Text size="xs" tone="muted">
                    60u (1.0px)
                  </Text>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    {OUTLINE_VS_FILL_ICONS.map((name) => (
                      <Ink key={name}>
                        <MatIcon name={name} mode="outline" size={16} />
                      </Ink>
                    ))}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    {OUTLINE_VS_FILL_ICONS.map((name) => (
                      <Ink key={name}>
                        <MatIcon name={name} mode="outline" size={20} />
                      </Ink>
                    ))}
                  </div>
                </TableCell>
                <TableCell className="whitespace-normal">
                  <Text size="xs">
                    Matches CommitMono stroke density and 1px hairline borders across every control
                    and nav row.
                  </Text>
                </TableCell>
              </TableRow>
              <TableRow>
                <TableCell>
                  <Text variant="code" size="xs">
                    -fill
                  </Text>
                </TableCell>
                <TableCell>
                  <Text size="xs" tone="muted">
                    Solid
                  </Text>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    {OUTLINE_VS_FILL_ICONS.map((name) => (
                      <Ink key={name}>
                        <MatIcon name={name} mode="fill" size={16} />
                      </Ink>
                    ))}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    {OUTLINE_VS_FILL_ICONS.map((name) => (
                      <Ink key={name}>
                        <MatIcon name={name} mode="fill" size={20} />
                      </Ink>
                    ))}
                  </div>
                </TableCell>
                <TableCell className="whitespace-normal">
                  <Text size="xs" tone="muted">
                    Too heavy for default chrome, and only 9 of 24 used icons actually change under
                    -fill (stroke-only glyphs like language, search, filter_list stay identical).
                  </Text>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>

        {/* 4B. Corner geometry zoom: sharp vs outlined vs rounded */}
        <div className="flex flex-col gap-3 border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Text variant="heading" level={3} size="xs">
              Square-corner check (40px zoom): sharp/ vs outlined/ vs rounded/
            </Text>
            <Badge variant="outline">All 3 ship in @material-symbols/svg-400</Badge>
          </div>
          <Text size="xs" tone="muted">
            Material Symbols compiles paths with baked geometry (fill=&quot;currentColor&quot;, no
            CSS strokeWidth or linecap). Picking the sharp/ directory is what gives true 90° corners
            and mitered joins — compare directly against outlined/ (small corner radius) and
            rounded/ (pill caps and joins).
          </Text>
          <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2 lg:grid-cols-3">
            {CORNER_COMPARISON.map(({ name, sharp, outlined, rounded }) => (
              <div key={name} className="flex flex-col gap-2 border border-border p-3">
                <Text variant="code" size="xs">
                  {name}
                </Text>
                <div className="grid grid-cols-3 gap-2">
                  <div className="flex flex-col items-center gap-1.5 border border-border bg-muted/40 p-2">
                    <Ink>
                      <MatIcon name={name} pathOverride={sharp} size={40} />
                    </Ink>
                    <Text size="xs">sharp</Text>
                  </div>
                  <div className="flex flex-col items-center gap-1.5 border border-border p-2">
                    <Ink tone="muted">
                      <MatIcon name={name} pathOverride={outlined} size={40} />
                    </Ink>
                    <Text size="xs" tone="muted">
                      outlined
                    </Text>
                  </div>
                  <div className="flex flex-col items-center gap-1.5 border border-border p-2">
                    <Ink tone="muted">
                      <MatIcon name={name} pathOverride={rounded} size={40} />
                    </Ink>
                    <Text size="xs" tone="muted">
                      rounded
                    </Text>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 4C. Weights 300 / 400 / 500 + alternatives & recommended config */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-3 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="xs">
              Weight packages (300 vs 400 vs 500)
            </Text>
            <Text size="xs" tone="muted">
              Only @material-symbols/svg-400 is installed in packages/ui, so 300 and 500 cannot be
              rendered live here. Each weight is a separate npm package exporting opsz=48 static
              SVGs:
            </Text>
            <div className="flex flex-col gap-2">
              <Text size="xs" tone="muted">
                <Text variant="code" size="xs">
                  @material-symbols/svg-300
                </Text>{" "}
                (not installed) — ~44u / 960u ≈ 0.73px at 16px. Sub-pixel and faint on dark
                surfaces at 16px; better suited to 24–48px icons than dense chrome.
              </Text>
              <Text size="xs">
                <Text variant="code" size="xs">
                  @material-symbols/svg-400
                </Text>{" "}
                (installed, recommended) — 60u / 960u = exact 1.0px at 16px, 1.125px at 18px
                (1rem), 1.25px at 20px. Because opsz=48 is optically lighter than opsz=24, weight
                400 already sits cleanly alongside CommitMono 400 and 1px borders.
              </Text>
              <Text size="xs" tone="muted">
                <Text variant="code" size="xs">
                  @material-symbols/svg-500
                </Text>{" "}
                (not installed) — ~76u / 960u ≈ 1.27px at 16px. Closer to Remix&apos;s stroke mass
                at 20px, but heavier inside 16px inline buttons.
              </Text>
            </div>
          </div>

          <div className="flex flex-col gap-3 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="xs">
              Recommended setup and notable alternatives
            </Text>
            <div className="flex flex-col gap-2">
              <Text size="xs">
                <Text variant="code" size="xs">
                  @material-symbols/svg-400/sharp/*.svg
                </Text>{" "}
                (outline) — extract the single &lt;path d&gt; into thin &lt;svg viewBox=&quot;0
                -960 960 960&quot; fill=&quot;currentColor&quot;&gt; components in src/icons/,
                omitting hardcoded width/height so @haku/ui&apos;s svg-4 / svg-3 utilities size them
                automatically.
              </Text>
              <Text size="xs" tone="muted">
                <Text variant="code" size="xs">
                  strokeWidth / linecap / linejoin
                </Text>{" "}
                — N/A (baked filled silhouettes). Square corners and flat caps are guaranteed by
                using sharp/ rather than outlined/ or rounded/.
              </Text>
              <div className="flex flex-wrap items-center gap-4 border-t border-border pt-3">
                <div className="flex items-center gap-2">
                  <Ink>
                    <MatIcon name="dock_to_right" size={16} />
                  </Ink>
                  <Text variant="code" size="xs" tone="muted">
                    dock_to_right
                  </Text>
                  <Text size="xs" tone="muted">
                    vs
                  </Text>
                  <Ink>
                    <MatIcon name="side_navigation" size={16} />
                  </Ink>
                  <Text variant="code" size="xs" tone="muted">
                    side_navigation
                  </Text>
                </div>
                <div className="flex items-center gap-2">
                  <Ink>
                    <MatIcon name="speed" size={16} />
                  </Ink>
                  <Text variant="code" size="xs" tone="muted">
                    speed
                  </Text>
                  <Text size="xs" tone="muted">
                    vs
                  </Text>
                  <Ink>
                    <MatIcon name="dashboard" size={16} />
                  </Ink>
                  <Text variant="code" size="xs" tone="muted">
                    dashboard
                  </Text>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Section>
    </div>
  );
}
