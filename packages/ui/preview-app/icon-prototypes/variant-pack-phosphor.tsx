// PROTOTYPE (#210) round 3, pack candidate: Phosphor (@phosphor-icons/react, MIT).
// Throwaway evaluation page: no tests, no abstractions.
import { useState, type ReactNode } from "react";
import {
  ArrowsClockwiseIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpDownIcon,
  CaretUpIcon,
  CheckIcon,
  CircleHalfIcon,
  CopySimpleIcon,
  DotsThreeIcon,
  DotsThreeVerticalIcon,
  EnvelopeSimpleIcon,
  EyeIcon,
  EyeSlashIcon,
  FunnelSimpleIcon,
  GaugeIcon,
  GearSixIcon,
  GlobeSimpleIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  SidebarSimpleIcon,
  TrashIcon,
  TrayIcon,
  XIcon,
  type Icon as PhosphorIcon,
  type IconWeight,
} from "@phosphor-icons/react";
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

type MatchQuality = "exact" | "close" | "partial";

type IconRow = {
  remixName: string;
  Remix: RemixiconComponentType;
  phosphorName: string;
  Phosphor: PhosphorIcon;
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
    phosphorName: "CaretDownIcon",
    Phosphor: CaretDownIcon,
    usedIn: "select, combobox",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiArrowLeftSLine",
    Remix: RiArrowLeftSLine,
    phosphorName: "CaretLeftIcon",
    Phosphor: CaretLeftIcon,
    usedIn: "pagination",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiArrowRightSLine",
    Remix: RiArrowRightSLine,
    phosphorName: "CaretRightIcon",
    Phosphor: CaretRightIcon,
    usedIn: "breadcrumb, dropdown-menu, pagination",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiArrowUpSLine",
    Remix: RiArrowUpSLine,
    phosphorName: "CaretUpIcon",
    Phosphor: CaretUpIcon,
    usedIn: "select",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiCheckLine",
    Remix: RiCheckLine,
    phosphorName: "CheckIcon",
    Phosphor: CheckIcon,
    usedIn: "code-block, combobox, command, copy-field, dropdown-menu, select",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiCloseLine",
    Remix: RiCloseLine,
    phosphorName: "XIcon",
    Phosphor: XIcon,
    usedIn: "combobox, dialog, sheet",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiEyeLine",
    Remix: RiEyeLine,
    phosphorName: "EyeIcon",
    Phosphor: EyeIcon,
    usedIn: "copy-field",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiEyeOffLine",
    Remix: RiEyeOffLine,
    phosphorName: "EyeSlashIcon",
    Phosphor: EyeSlashIcon,
    usedIn: "copy-field",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiFileCopyLine",
    Remix: RiFileCopyLine,
    phosphorName: "CopySimpleIcon",
    Phosphor: CopySimpleIcon,
    usedIn: "code-block, copy-field",
    scope: "library",
    quality: "exact",
    note: "Cleaner offset back edge than CopyIcon",
  },
  {
    remixName: "RiMoreLine",
    Remix: RiMoreLine,
    phosphorName: "DotsThreeIcon",
    Phosphor: DotsThreeIcon,
    usedIn: "breadcrumb",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiSearchLine",
    Remix: RiSearchLine,
    phosphorName: "MagnifyingGlassIcon",
    Phosphor: MagnifyingGlassIcon,
    usedIn: "command",
    scope: "library",
    quality: "exact",
  },
  {
    remixName: "RiSideBarLine",
    Remix: RiSideBarLine,
    phosphorName: "SidebarSimpleIcon",
    Phosphor: SidebarSimpleIcon,
    usedIn: "sidebar",
    scope: "library",
    quality: "close",
    note: "Matches split rail, but outer frame is visibly rounded",
  },

  // packages/ui/preview-app (12 additional console / gallery / shell icons)
  {
    remixName: "RiAddLine",
    Remix: RiAddLine,
    phosphorName: "PlusIcon",
    Phosphor: PlusIcon,
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiContrast2Line",
    Remix: RiContrast2Line,
    phosphorName: "CircleHalfIcon",
    Phosphor: CircleHalfIcon,
    usedIn: "preview-app/main (theme toggle)",
    scope: "preview",
    quality: "partial",
    note: "Hatched right half in regular; switch to weight='fill' for a solid half",
  },
  {
    remixName: "RiDashboardLine",
    Remix: RiDashboardLine,
    phosphorName: "GaugeIcon",
    Phosphor: GaugeIcon,
    usedIn: "console-demo",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiDeleteBinLine",
    Remix: RiDeleteBinLine,
    phosphorName: "TrashIcon",
    Phosphor: TrashIcon,
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiExpandUpDownLine",
    Remix: RiExpandUpDownLine,
    phosphorName: "CaretUpDownIcon",
    Phosphor: CaretUpDownIcon,
    usedIn: "console-demo",
    scope: "preview",
    quality: "close",
    note: "Slightly wider chevrons than Remix's compact pair",
  },
  {
    remixName: "RiFilter3Line",
    Remix: RiFilter3Line,
    phosphorName: "FunnelSimpleIcon",
    Phosphor: FunnelSimpleIcon,
    usedIn: "console-demo",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiGlobalLine",
    Remix: RiGlobalLine,
    phosphorName: "GlobeSimpleIcon",
    Phosphor: GlobeSimpleIcon,
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
    note: "Single meridian reads cleaner at 16px than GlobeIcon",
  },
  {
    remixName: "RiInboxLine",
    Remix: RiInboxLine,
    phosphorName: "TrayIcon",
    Phosphor: TrayIcon,
    usedIn: "console-demo",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiMailLine",
    Remix: RiMailLine,
    phosphorName: "EnvelopeSimpleIcon",
    Phosphor: EnvelopeSimpleIcon,
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiMore2Line",
    Remix: RiMore2Line,
    phosphorName: "DotsThreeVerticalIcon",
    Phosphor: DotsThreeVerticalIcon,
    usedIn: "components-gallery",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiRefreshLine",
    Remix: RiRefreshLine,
    phosphorName: "ArrowsClockwiseIcon",
    Phosphor: ArrowsClockwiseIcon,
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
  },
  {
    remixName: "RiSettings3Line",
    Remix: RiSettings3Line,
    phosphorName: "GearSixIcon",
    Phosphor: GearSixIcon,
    usedIn: "console-demo, components-gallery",
    scope: "preview",
    quality: "exact",
    note: "6-tooth gear stays clearer at 16px than 8-tooth GearIcon",
  },
];

const FAMILY_PAIRS: {
  label: string;
  ascii: AsciiIconName;
  phosphorName: string;
  Phosphor: PhosphorIcon;
}[] = [
  { label: "mail", ascii: "mail", phosphorName: "EnvelopeSimpleIcon", Phosphor: EnvelopeSimpleIcon },
  { label: "inbox", ascii: "inbox", phosphorName: "TrayIcon", Phosphor: TrayIcon },
  { label: "globe", ascii: "globe", phosphorName: "GlobeSimpleIcon", Phosphor: GlobeSimpleIcon },
  { label: "search", ascii: "search", phosphorName: "MagnifyingGlassIcon", Phosphor: MagnifyingGlassIcon },
  { label: "delete", ascii: "trash", phosphorName: "TrashIcon", Phosphor: TrashIcon },
  { label: "settings", ascii: "settings", phosphorName: "GearSixIcon", Phosphor: GearSixIcon },
  { label: "check", ascii: "check", phosphorName: "CheckIcon", Phosphor: CheckIcon },
  { label: "close", ascii: "close", phosphorName: "XIcon", Phosphor: XIcon },
  { label: "more", ascii: "more", phosphorName: "DotsThreeIcon", Phosphor: DotsThreeIcon },
];

const WEIGHTS: {
  weight: IconWeight;
  strokeAt16: string;
  note: string;
  recommended?: boolean;
}[] = [
  {
    weight: "thin",
    strokeAt16: "8u (0.5px)",
    note: "Faint on dark surfaces; sub-pixel strokes vanish at 16px.",
  },
  {
    weight: "light",
    strokeAt16: "12u (0.75px)",
    note: "Lighter than CommitMono; slight softness on 1x displays.",
  },
  {
    weight: "regular",
    strokeAt16: "16u (1.0px)",
    note: "Lands on exact 1px orthogonal edges at 16px; calm beside CommitMono.",
    recommended: true,
  },
  {
    weight: "bold",
    strokeAt16: "24u (1.5px)",
    note: "Stronger weight match at 20px, but larger 12u corner radii and tighter counters at 16px.",
  },
  {
    weight: "fill",
    strokeAt16: "Solid",
    note: "Too heavy for inline chrome; useful only for active states or CircleHalfIcon.",
  },
  {
    weight: "duotone",
    strokeAt16: "16u + 20% fill",
    note: "Two-tone translucency clashes with Haku's flat 1-bit monochrome feel.",
  },
];

const WEIGHT_STRIP_ICONS: { name: string; Icon: PhosphorIcon }[] = [
  { name: "CopySimple", Icon: CopySimpleIcon },
  { name: "EnvelopeSimple", Icon: EnvelopeSimpleIcon },
  { name: "Tray", Icon: TrayIcon },
  { name: "GlobeSimple", Icon: GlobeSimpleIcon },
  { name: "MagnifyingGlass", Icon: MagnifyingGlassIcon },
  { name: "GearSix", Icon: GearSixIcon },
  { name: "SidebarSimple", Icon: SidebarSimpleIcon },
  { name: "Trash", Icon: TrashIcon },
];

const NAV_ITEMS: { key: string; label: string; Icon: PhosphorIcon; count?: number }[] = [
  { key: "overview", label: "Overview", Icon: GaugeIcon },
  { key: "inbox", label: "Inbox", Icon: TrayIcon, count: 38 },
  { key: "mail", label: "Mail accounts", Icon: EnvelopeSimpleIcon, count: 12 },
  { key: "domains", label: "Domains", Icon: GlobeSimpleIcon, count: 4 },
  { key: "filters", label: "Filters", Icon: FunnelSimpleIcon, count: 2 },
  { key: "settings", label: "Settings", Icon: GearSixIcon },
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
  if (quality === "close") {
    return (
      <Badge variant="outline">
        <Text size="xs" tone="warning">
          Close
        </Text>
      </Badge>
    );
  }
  return (
    <Badge variant="outline">
      <Text size="xs" tone="destructive">
        Partial
      </Text>
    </Badge>
  );
}

/** Exact CopyField markup from @haku/ui/components/copy-field, swapping only the 4 icons to Phosphor. */
function PhosphorCopyField({
  label,
  value,
  secret = false,
  weight,
}: {
  label: string;
  value: string;
  secret?: boolean;
  weight: IconWeight;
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
              {revealed ? <EyeSlashIcon weight={weight} /> : <EyeIcon weight={weight} />}
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            {copied ? <CheckIcon weight={weight} /> : <CopySimpleIcon weight={weight} />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

export function VariantPackPhosphor() {
  const [tableWeight, setTableWeight] = useState<IconWeight>("regular");
  const [activeNav, setActiveNav] = useState("inbox");
  const [activeWeightMode, setActiveWeightMode] = useState<"regular" | "bold" | "fill">("regular");

  const libraryRows = ICON_ROWS.filter((r) => r.scope === "library");
  const previewRows = ICON_ROWS.filter((r) => r.scope === "preview");

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 bg-background px-4 py-8 pb-16 md:px-10">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Phosphor Icons</PageHeaderTitle>
            <PageHeaderDescription>
              Round 3 candidate pack for #210: @phosphor-icons/react v2.1.10 evaluated against
              Haku&apos;s Remix Icon usage, coverage-ASCII icons, and live @haku/ui controls.
            </PageHeaderDescription>
          </div>
          <Badge variant="outline">MIT · 1,512 icons · 6 weights</Badge>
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
              MIT licence. 1,512 icons × 6 weights (thin, light, regular, bold, fill, duotone) =
              9,072 variants on a 256×256 viewBox.
            </Text>
          </div>
          <div className="flex flex-col gap-1.5">
            <Text variant="heading" level={3} size="xs">
              Coverage gaps
            </Text>
            <Text size="xs" tone="muted">
              12/12 library icons and 12/12 console/playground icons mapped (0 missing). One partial
              match: CircleHalfIcon hatches in regular (needs weight=&quot;fill&quot; for a solid
              half). SidebarSimpleIcon has a softer rounded frame than Remix.
            </Text>
          </div>
          <div className="flex flex-col gap-1.5">
            <Text variant="heading" level={3} size="xs">
              Sharpness at 16px
            </Text>
            <Text size="xs" tone="muted">
              256 / 16 = 16 exact. In regular, 16-unit strokes land at 1.0px exact CSS pixels on
              orthogonal edges (CopySimple, Tray, SidebarSimple). Curves and terminals are softer
              because rounded caps and joins are baked into every path.
            </Text>
          </div>
          <div className="flex flex-col gap-1.5">
            <Text variant="heading" level={3} size="xs">
              Tree-shaking and imports
            </Text>
            <Text size="xs" tone="muted">
              ESM with sideEffects: false and /* @__PURE__ */ annotations; named imports (CopyIcon,
              etc. — bare names are deprecated) tree-shake cleanly. Also ships per-icon CSR paths
              and a context-free @phosphor-icons/react/ssr subpath for RSC. Trade-off: each imported
              icon embeds all 6 weights because weight is a runtime prop.
            </Text>
          </div>
          <div className="flex flex-col gap-1.5 md:col-span-2">
            <Text variant="heading" level={3} size="xs">
              Verdict for Haku
            </Text>
            <Text size="xs">
              Strong, low-risk MIT fallback on coverage and 16px grid alignment, with useful
              multi-weight states via regular/bold/fill. However, Phosphor&apos;s rounded caps and
              rounded box corners are baked into filled SVG paths (no strokeWidth or square linecap
              control), so it feels slightly friendlier and rounder than Haku&apos;s square-corner
              CommitMono aesthetic. Adopt if you value multi-weight flexibility and breadth over
              strictly geometric square corners.
            </Text>
          </div>
        </div>
      </Section>

      {/* 1. Remix -> Phosphor mapping table */}
      <Section title="Remix Icon mapping (exact 16px and 20px)">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Text size="xs" tone="muted">
            All 12 icons in packages/ui/src plus 12 additional icons in preview-app (24 total).
            Rendered with exact CSS px sizes (16px and 20px), independent of the 112.5% (18px) root
            font size.
          </Text>
          <div className="flex items-center gap-2">
            <Text size="xs" tone="muted">
              Weight:
            </Text>
            <SegmentedControl
              aria-label="Preview weight for mapping table"
              value={tableWeight}
              onValueChange={(v) => setTableWeight(v as IconWeight)}
              options={[
                { value: "regular", label: "regular" },
                { value: "bold", label: "bold" },
                { value: "light", label: "light" },
                { value: "thin", label: "thin" },
                { value: "fill", label: "fill" },
                { value: "duotone", label: "duotone" },
              ]}
            />
          </div>
        </div>

        <div className="border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Remix icon</TableHead>
                <TableHead>Phosphor icon</TableHead>
                <TableHead>Match</TableHead>
                <TableHead className="text-center">Remix 16px</TableHead>
                <TableHead className="text-center">Phosphor 16px</TableHead>
                <TableHead className="text-center">Phosphor 20px</TableHead>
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
                const Phosphor = row.Phosphor;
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
                        <Text variant="code" size="xs">
                          {row.phosphorName}
                        </Text>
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
                        <Phosphor size={16} weight={tableWeight} />
                      </Ink>
                    </TableCell>
                    <TableCell className="text-center">
                      <Ink>
                        <Phosphor size={20} weight={tableWeight} />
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
                const Phosphor = row.Phosphor;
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
                        <Text variant="code" size="xs">
                          {row.phosphorName}
                        </Text>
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
                        <Phosphor size={16} weight={tableWeight} />
                      </Ink>
                    </TableCell>
                    <TableCell className="text-center">
                      <Ink>
                        <Phosphor size={20} weight={tableWeight} />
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
          (9 icons). Large AsciiIcon (84px, hoverable) paired with Phosphor ({tableWeight}) at exact
          20px and 16px.
        </Text>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FAMILY_PAIRS.map(({ label, ascii, phosphorName, Phosphor }) => (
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
                    {phosphorName}
                  </Text>
                </div>
              </div>
              <div className="flex flex-col items-end gap-3 border-l border-border pl-4">
                <div className="flex items-center gap-2">
                  <Text size="xs" tone="muted">
                    20px
                  </Text>
                  <Ink>
                    <Phosphor size={20} weight={tableWeight} />
                  </Ink>
                </div>
                <div className="flex items-center gap-2">
                  <Text size="xs" tone="muted">
                    16px
                  </Text>
                  <Ink>
                    <Phosphor size={16} weight={tableWeight} />
                  </Ink>
                </div>
              </div>
            </div>
          ))}
        </div>
        <Text size="xs" tone="muted">
          Read: AsciiIcon draws hard, rectilinear CommitMono cells; Phosphor draws smooth vector
          curves with rounded ends. They do not read as one unified drawing hand when placed side by
          side, though Phosphor stays quiet enough to work for inline chrome while AsciiIcon handles
          empty states and hero art.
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
              Real @haku/ui Button controls (svg-4 renders icons at 1rem = 18px at 112.5% root;
              icon-xs uses svg-3 = 13.5px).
            </Text>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="icon" aria-label="Refresh">
                <ArrowsClockwiseIcon weight={tableWeight} />
              </Button>
              <Button variant="outline" size="icon" aria-label="Search">
                <MagnifyingGlassIcon weight={tableWeight} />
              </Button>
              <Button variant="outline" size="icon" aria-label="Filter">
                <FunnelSimpleIcon weight={tableWeight} />
              </Button>
              <Button variant="outline" size="icon" aria-label="Copy">
                <CopySimpleIcon weight={tableWeight} />
              </Button>
              <Button variant="outline" size="icon" aria-label="Settings">
                <GearSixIcon weight={tableWeight} />
              </Button>
              <Button variant="destructive" size="icon" aria-label="Delete">
                <TrashIcon weight={tableWeight} />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="default">
                <PlusIcon weight={tableWeight} data-icon="inline-start" />
                Add domain
              </Button>
              <Button variant="outline" size="default">
                <ArrowsClockwiseIcon weight={tableWeight} data-icon="inline-start" />
                Verify DNS
              </Button>
              <Button variant="outline" size="icon-sm" aria-label="More options">
                <DotsThreeVerticalIcon weight={tableWeight} />
              </Button>
              <Button variant="outline" size="icon-xs" aria-label="Close">
                <XIcon weight={tableWeight} />
              </Button>
            </div>
          </div>

          {/* CopyField (Phosphor vs Remix) */}
          <div className="flex flex-col gap-4 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="xs">
              CopyField (Phosphor vs current Remix)
            </Text>
            <PhosphorCopyField
              label="SMTP host (Phosphor)"
              value="smtp.eu-central.haku.email"
              weight={tableWeight}
            />
            <PhosphorCopyField
              label="API key (Phosphor, secret)"
              value="haku_live_9f4a2e8c1d7b6035a8c4e1f2"
              secret
              weight={tableWeight}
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
                Active row icon weight:
              </Text>
              <SegmentedControl
                aria-label="Active sidebar row icon weight"
                value={activeWeightMode}
                onValueChange={(v) => setActiveWeightMode(v as "regular" | "bold" | "fill")}
                options={[
                  { value: "regular", label: "regular" },
                  { value: "bold", label: "bold" },
                  { value: "fill", label: "fill" },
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
                      <CaretUpDownIcon size={16} weight={tableWeight} />
                    </Ink>
                  </div>
                </SidebarHeader>
                <SidebarContent className="px-2">
                  <SidebarGroup>
                    <SidebarGroupLabel>Instance</SidebarGroupLabel>
                    <SidebarMenu>
                      {NAV_ITEMS.map(({ key, label, Icon, count }) => {
                        const isActive = activeNav === key;
                        const w: IconWeight = isActive ? activeWeightMode : tableWeight;
                        return (
                          <SidebarMenuItem key={key}>
                            <SidebarMenuButton
                              isActive={isActive}
                              onClick={() => setActiveNav(key)}
                            >
                              <Icon weight={w} />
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
                    <SidebarSimpleIcon weight={tableWeight} />
                  </Button>
                  <Text size="xs" tone="muted">
                    prod-eu
                  </Text>
                  <Ink tone="muted">
                    <CaretRightIcon size={16} weight={tableWeight} />
                  </Ink>
                  <Text size="xs">
                    {NAV_ITEMS.find((n) => n.key === activeNav)?.label ?? "Inbox"}
                  </Text>
                </div>
                <div className="flex flex-col gap-2 p-4">
                  <Text size="xs" tone="muted">
                    Active row uses Haku&apos;s › caret and sidebar-accent fill. Phosphor&apos;s
                    weight prop lets an active row step up to bold or fill if wanted, though
                    keeping regular matches Haku&apos;s calm monochrome hierarchy best.
                  </Text>
                </div>
              </SidebarInset>
            </Text>
          </div>
        </div>
      </Section>

      {/* 4. Pack options for Haku's look */}
      <Section title="Pack options: weight, stroke width, linecap">
        <div className="flex flex-col gap-4 border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Weight</TableHead>
                <TableHead>Geometry at 16px</TableHead>
                <TableHead>16px strip</TableHead>
                <TableHead>20px strip</TableHead>
                <TableHead>Fit for Haku</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {WEIGHTS.map(({ weight, strokeAt16, note, recommended }) => (
                <TableRow
                  key={weight}
                  className={recommended ? "bg-muted/50 hover:bg-muted/60" : undefined}
                >
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Text variant="code" size="xs">
                        {weight}
                      </Text>
                      {recommended && <Badge variant="outline">Recommended</Badge>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Text size="xs" tone="muted">
                      {strokeAt16}
                    </Text>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {WEIGHT_STRIP_ICONS.map(({ name, Icon }) => (
                        <Ink key={name}>
                          <Icon size={16} weight={weight} />
                        </Ink>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {WEIGHT_STRIP_ICONS.map(({ name, Icon }) => (
                        <Ink key={name}>
                          <Icon size={20} weight={weight} />
                        </Ink>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <Text size="xs" tone={recommended ? "foreground" : "muted"}>
                      {note}
                    </Text>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {/* Close-up of baked rounded corners & option capability notes */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-3 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="xs">
              Baked geometry check (40px zoom, regular)
            </Text>
            <Text size="xs" tone="muted">
              Phosphor compiles every weight into filled SVG paths (fill=&quot;currentColor&quot;),
              not stroked lines. Setting strokeWidth, strokeLinecap=&quot;square&quot;, or
              strokeLinejoin=&quot;miter&quot; has no effect — rounded corners (8u in regular, 12u
              in bold) are permanent.
            </Text>
            <div className="flex flex-wrap items-center gap-4 pt-1">
              {[
                { label: "CopySimple", Icon: CopySimpleIcon },
                { label: "SidebarSimple", Icon: SidebarSimpleIcon },
                { label: "Tray", Icon: TrayIcon },
                { label: "EnvelopeSimple", Icon: EnvelopeSimpleIcon },
                { label: "X", Icon: XIcon },
                { label: "Plus", Icon: PlusIcon },
              ].map(({ label, Icon }) => (
                <div
                  key={label}
                  className="flex flex-col items-center gap-1.5 border border-border p-2"
                >
                  <Ink>
                    <Icon size={40} weight="regular" />
                  </Ink>
                  <Text size="xs" tone="muted">
                    {label}
                  </Text>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-3 border border-border bg-card p-4">
            <Text variant="heading" level={3} size="xs">
              Recommended configuration
            </Text>
            <div className="flex flex-col gap-2">
              <Text size="xs">
                <Text variant="code" size="xs">
                  weight=&quot;regular&quot;
                </Text>{" "}
                — default via{" "}
                <Text variant="code" size="xs">
                  IconContext.Provider
                </Text>{" "}
                (or explicit prop when using{" "}
                <Text variant="code" size="xs">
                  @phosphor-icons/react/ssr
                </Text>
                ). Gives exact 1.0px rectilinear edges at 16px and keeps corner radii smaller than
                bold.
              </Text>
              <Text size="xs" tone="muted">
                <Text variant="code" size="xs">
                  color
                </Text>{" "}
                — leave unset; defaults to currentColor so Haku&apos;s Text tone and fg-* utilities
                control light/dark colour automatically.
              </Text>
              <Text size="xs" tone="muted">
                <Text variant="code" size="xs">
                  strokeWidth / linecap / linejoin
                </Text>{" "}
                — unavailable (filled paths). Cannot match Haku&apos;s strict 0px corner radius on
                rectangular icons like SidebarSimple or Tray.
              </Text>
              <Text size="xs" tone="muted">
                <Text variant="code" size="xs">
                  mirrored
                </Text>{" "}
                — supported for RTL flipping if webmail needs RTL later.
              </Text>
            </div>
          </div>
        </div>
      </Section>
    </div>
  );
}
