// PROTOTYPE (#210), variant neon: Dithered 16x16 pixel SVG icons for Haku.
import { useEffect, useId, useRef, useState } from "react";
import { Badge } from "@haku/ui/components/badge";
import { Button } from "@haku/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@haku/ui/components/card";
import { CopyField } from "@haku/ui/components/copy-field";
import { Divider } from "@haku/ui/components/divider";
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
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@haku/ui/components/sidebar";
import { Spinner } from "@haku/ui/components/spinner";
import { StatusGlyph } from "@haku/ui/components/status-glyph";
import { Text } from "@haku/ui/components/text";
import { useCopy } from "@haku/ui/hooks/use-copy";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";

import {
  COMPILED_NEON_ICONS,
  NEON_ICON_META,
  NEON_ICON_NAMES,
  NeonIcon,
  NeonPixelGrid,
  type NeonIconName,
} from "./neon/icons";

const MASK = "•";

const SIDEBAR_ITEMS: {
  key: string;
  label: string;
  icon: NeonIconName;
  count?: number;
  description: string;
}[] = [
  {
    key: "inbox",
    label: "Inbox",
    icon: "inbox",
    count: 38,
    description: "Incoming messages waiting for triage in this instance.",
  },
  {
    key: "mail",
    label: "Sent mail",
    icon: "mail",
    description: "Outbound deliveries and SMTP queue history.",
  },
  {
    key: "domains",
    label: "Domains",
    icon: "globe",
    count: 4,
    description: "Verified sending domains, DKIM keys and SPF records.",
  },
  {
    key: "filters",
    label: "Filters",
    icon: "filter",
    count: 6,
    description: "Inbound routing rules and spam thresholds.",
  },
  {
    key: "trash",
    label: "Trash",
    icon: "delete",
    description: "Deleted messages kept for 30 days before purge.",
  },
  {
    key: "settings",
    label: "Settings",
    icon: "settings",
    description: "Instance retention, webhooks and access tokens.",
  },
];

const TEXT_GLYPHS = [
  { glyph: "›", role: "Caret, active nav, collapsible" },
  { glyph: "×", role: "Close, clear, dismiss" },
  { glyph: "+", role: "Add item, done checklist" },
  { glyph: "✓", role: "Copied feedback, selected" },
  { glyph: "…", role: "Overflow menu, truncation" },
] as const;

const TONE_SWATCHES = [
  { label: "foreground", tone: "foreground", surface: "bg-card border-border" },
  { label: "muted", tone: "muted", surface: "bg-card border-border" },
  { label: "inverse", tone: "inverse", surface: "bg-primary border-primary" },
  { label: "success", tone: "success", surface: "bg-card border-border" },
  { label: "warning", tone: "warning", surface: "bg-card border-border" },
  { label: "destructive", tone: "destructive", surface: "bg-card border-border" },
  { label: "info", tone: "info", surface: "bg-card border-border" },
] as const;

/** A CopyField composed from @haku/ui's InputGroup primitives using Neon icons and the CommitMono check glyph. */
function NeonCopyField({
  label,
  value,
  secret = false,
  dither,
  reducedMotion,
}: {
  label: string;
  value: string;
  secret?: boolean;
  dither: boolean;
  reducedMotion: boolean;
}) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);
  const { copied, copy } = useCopy();
  const masked = secret && !revealed;
  const noun = label.toLowerCase();

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <InputGroup>
        <InputGroupInput
          id={id}
          readOnly
          value={masked ? MASK.repeat(Math.min(value.length, 28)) : value}
          autoComplete="off"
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
              <NeonIcon
                name={revealed ? "eye-off" : "eye"}
                size={16}
                dither={dither}
                active={revealed}
                reducedMotion={reducedMotion}
              />
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            {copied ? (
              <Text variant="label" tone="success" aria-hidden="true">
                ✓
              </Text>
            ) : (
              <NeonIcon
                name="copy"
                size={16}
                dither={dither}
                reducedMotion={reducedMotion}
              />
            )}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <output className="sr-only">{copied ? "Copied to clipboard" : ""}</output>
    </div>
  );
}

/** Triggers a single quantized 4-step (4x90deg) turn on refresh so pixels stay crisp at every step. */
function useQuantizedSpin(reducedMotion: boolean) {
  const [quarterTurns, setQuarterTurns] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const trigger = () => {
    if (reducedMotion || spinning) return;
    setSpinning(true);
    let step = 0;
    const advance = () => {
      step += 1;
      setQuarterTurns((t) => t + 1);
      if (step < 4) {
        timerRef.current = window.setTimeout(advance, 85);
      } else {
        setSpinning(false);
      }
    };
    advance();
  };

  return { quarterTurns, spinning, trigger };
}

export function VariantNeon() {
  const osReduced = usePrefersReducedMotion();
  const [fillMode, setFillMode] = useState<"dithered" | "1-bit">("dithered");
  const [statePreview, setStatePreview] = useState<"rest" | "active">("rest");
  const [motionMode, setMotionMode] = useState<"system" | "reduced">("system");
  const [selectedIcon, setSelectedIcon] = useState<NeonIconName>("inbox");
  const [hoveredIcon, setHoveredIcon] = useState<NeonIconName | null>(null);

  // Context demo states
  const [activeNav, setActiveNav] = useState("inbox");
  const [sidebarScale, setSidebarScale] = useState<"16" | "20" | "32">("20");
  const [sidebarCollapsedNote, setSidebarCollapsedNote] = useState(false);
  const [filterEnabled, setFilterEnabled] = useState(true);
  const [syncCount, setSyncCount] = useState(1);
  const toolbarCopy = useCopy();

  const dither = fillMode === "dithered";
  const reducedMotion = motionMode === "reduced" || osReduced;
  const refreshSpin = useQuantizedSpin(reducedMotion);

  const selectedMeta = NEON_ICON_META[selectedIcon];
  const selectedStats = COMPILED_NEON_ICONS[selectedIcon];
  const currentNavItem = SIDEBAR_ITEMS.find((item) => item.key === activeNav) ?? SIDEBAR_ITEMS[0]!;
  const sidebarIconPx = Number(sidebarScale);
  const sidebarIconClass =
    sidebarScale === "32" ? "size-8!" : sidebarScale === "20" ? "size-5!" : "size-4!";

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-12 px-4 py-8 pb-16 md:px-8">
      {/* Header + rationale */}
      <div className="flex flex-col gap-6">
        <PageHeader>
          <PageHeaderRow>
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <PageHeaderTitle>Haku icons: dithered 16×16 pixel SVG</PageHeaderTitle>
                <Badge variant="outline">variant neon</Badge>
              </div>
              <PageHeaderDescription>
                One 16×16 pixel grid with solid 1-cell contours and ordered Bayer interior fills,
                drawn in currentColor.
              </PageHeaderDescription>
            </div>
          </PageHeaderRow>
        </PageHeader>

        <Card>
          <CardHeader>
            <CardTitle>Why dithered 16×16 pixel SVG</CardTitle>
            <CardDescription>
              Direct comparison against the other candidates on issue #210.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Text variant="body" size="xs" className="leading-relaxed">
              Coverage ASCII works as hero art at 64px and above, but smudges below 32px and
              requires canvas rendering instead of inheriting currentColor inside button and sidebar
              slots. Box-drawing characters inherit CommitMono&apos;s rectangular aspect ratio and
              cannot form circles or diagonals such as globe, search, refresh, eye or settings. Flat
              1-bit pixel icons stay legible at 16px, yet feel generic on their own. Adding an
              ordered Bayer checkerboard fill inside each 16×16 contour ties icons directly to
              Haku&apos;s dithered BarChart, Sparkline, Skeleton and Divider: at 16px each cell is
              1 CSS pixel, and at 32px each cell is 2 CSS pixels — the exact cell size used by
              BarChart and Divider.
            </Text>
            <div className="grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <Text variant="label" tone="foreground">
                  16px inline (1×)
                </Text>
                <Text variant="caption">
                  1px grid cells inside buttons, CopyField and compact sidebar rows.
                </Text>
              </div>
              <div className="flex flex-col gap-1">
                <Text variant="label" tone="foreground">
                  20px control (1.25×)
                </Text>
                <Text variant="caption">
                  Comfortable optical step for standalone icon buttons and dense navigation.
                </Text>
              </div>
              <div className="flex flex-col gap-1">
                <Text variant="label" tone="foreground">
                  32px navigation (2×)
                </Text>
                <Text variant="caption">
                  Exact 2px dither cells matching Haku&apos;s dithered charts and section headers.
                </Text>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Section 01: 12 icons at 16px, 20px and 32px */}
      <section className="flex flex-col gap-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-col gap-1">
            <Text variant="kicker" level={2} size="sm">
              01 Specimen matrix
            </Text>
            <Text variant="muted" size="xs">
              All 12 icons hand-drawn on a 16×16 grid at 16px, 20px and 32px. Hover or click any
              tile to inspect its pixel lattice.
            </Text>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Text variant="label">Fill</Text>
              <SegmentedControl
                aria-label="Icon fill style"
                value={fillMode}
                onValueChange={(v) => setFillMode(v === "1-bit" ? "1-bit" : "dithered")}
                options={[
                  { value: "dithered", label: "dithered" },
                  { value: "1-bit", label: "1-bit" },
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <Text variant="label">State</Text>
              <SegmentedControl
                aria-label="Icon state preview"
                value={statePreview}
                onValueChange={(v) => setStatePreview(v === "active" ? "active" : "rest")}
                options={[
                  { value: "rest", label: "rest" },
                  { value: "active", label: "active" },
                ]}
              />
            </div>
            <div className="flex items-center gap-2">
              <Text variant="label">Motion</Text>
              <SegmentedControl
                aria-label="Motion preference"
                value={motionMode}
                onValueChange={(v) => setMotionMode(v === "reduced" ? "reduced" : "system")}
                options={[
                  { value: "system", label: osReduced ? "os reduced" : "on" },
                  { value: "reduced", label: "reduced" },
                ]}
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {NEON_ICON_NAMES.map((name) => {
            const isSelected = selectedIcon === name;
            const isActive = statePreview === "active" || hoveredIcon === name;
            const meta = NEON_ICON_META[name];
            return (
              <button
                key={name}
                type="button"
                aria-label={`Inspect ${name} icon`}
                aria-pressed={isSelected}
                onClick={() => setSelectedIcon(name)}
                onMouseEnter={() => setHoveredIcon(name)}
                onMouseLeave={() => setHoveredIcon((prev) => (prev === name ? null : prev))}
                onFocus={() => setHoveredIcon(name)}
                onBlur={() => setHoveredIcon((prev) => (prev === name ? null : prev))}
                className={`flex flex-col gap-4 border p-4 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none ${
                  isSelected
                    ? "border-foreground bg-muted/60"
                    : "border-border bg-card hover:border-input hover:bg-muted/30"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Text variant="code">{name}</Text>
                    {isSelected && (
                      <Text variant="caption" tone="foreground">
                        ›
                      </Text>
                    )}
                  </div>
                  <Text variant="caption">{meta.category}</Text>
                </div>

                <div className="flex items-end justify-between gap-4 border-t border-border pt-4">
                  <div className="flex flex-col items-center gap-2">
                    <div className="flex size-8 items-center justify-center">
                      <Text render={<span className="inline-flex" />} tone="foreground">
                        <NeonIcon
                          name={name}
                          size={16}
                          dither={dither}
                          active={isActive}
                          reducedMotion={reducedMotion}
                        />
                      </Text>
                    </div>
                    <Text variant="caption" className="tabular-nums">
                      16px
                    </Text>
                  </div>

                  <div className="flex flex-col items-center gap-2">
                    <div className="flex size-8 items-center justify-center">
                      <Text render={<span className="inline-flex" />} tone="foreground">
                        <NeonIcon
                          name={name}
                          size={20}
                          dither={dither}
                          active={isActive}
                          reducedMotion={reducedMotion}
                        />
                      </Text>
                    </div>
                    <Text variant="caption" className="tabular-nums">
                      20px
                    </Text>
                  </div>

                  <div className="flex flex-col items-center gap-2">
                    <div className="flex size-8 items-center justify-center">
                      <Text render={<span className="inline-flex" />} tone="foreground">
                        <NeonIcon
                          name={name}
                          size={32}
                          dither={dither}
                          active={isActive}
                          reducedMotion={reducedMotion}
                        />
                      </Text>
                    </div>
                    <Text variant="caption" className="tabular-nums">
                      32px
                    </Text>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected icon pixel lattice inspector + currentColor token verification */}
        <Card size="sm">
          <CardHeader>
            <CardTitle>
              Lattice inspector: <Text variant="code">{selectedIcon}</Text>
            </CardTitle>
            <CardDescription>
              {selectedMeta.label} — {selectedStats.solidCount} contour cells,{" "}
              {dither ? `${selectedStats.ditherCount} Bayer dither cells` : "dither disabled"}.
              Inherits currentColor across every Haku tone token.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-6 md:flex-row md:items-center">
            <Text render={<div className="inline-flex" />} tone="foreground">
              <NeonPixelGrid
                name={selectedIcon}
                dither={dither}
                active={statePreview === "active"}
                reducedMotion={reducedMotion}
              />
            </Text>
            <div className="flex flex-1 flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                {TONE_SWATCHES.map((swatch) => (
                  <div
                    key={swatch.label}
                    className={`flex items-center gap-2 border px-3 py-2 ${swatch.surface}`}
                  >
                    <Text render={<span className="inline-flex" />} tone={swatch.tone}>
                      <NeonIcon
                        name={selectedIcon}
                        size={16}
                        dither={dither}
                        active={statePreview === "active"}
                        reducedMotion={reducedMotion}
                      />
                    </Text>
                    <Text variant="caption" tone={swatch.tone}>
                      {swatch.label}
                    </Text>
                  </div>
                ))}
              </div>
              <Text variant="caption">
                Toggle light and dark in the top bar: every stroke and Bayer cell redraws in
                currentColor with zero CSS filters or script observers.
              </Text>
            </div>
          </CardContent>
        </Card>
      </section>

      <Divider label="in context" />

      {/* Section 02: Real @haku/ui components in context */}
      <section className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <Text variant="kicker" level={2} size="sm">
            02 In context
          </Text>
          <Text variant="muted" size="xs">
            Real @haku/ui Button, CopyField / InputGroup, and Sidebar components using the 16×16
            dithered set.
          </Text>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Context A: Outline icon buttons */}
          <Card>
            <CardHeader>
              <CardTitle>Outline icon buttons</CardTitle>
              <CardDescription>
                Bracketed outline buttons at icon, icon-sm and icon-xs, plus labeled actions. Click
                refresh or copy to test one-shot feedback.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
              <div className="flex flex-col gap-2">
                <Text variant="label">Icon-only outline controls</Text>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Refresh DNS status"
                    onClick={() => {
                      refreshSpin.trigger();
                      setSyncCount((c) => c + 1);
                    }}
                  >
                    <NeonIcon
                      name="refresh"
                      dither={dither}
                      active={refreshSpin.spinning}
                      quarterTurns={refreshSpin.quarterTurns}
                      reducedMotion={reducedMotion}
                    />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Copy record"
                    onClick={() => void toolbarCopy.copy("v=spf1 include:_spf.haku.example ~all")}
                  >
                    {toolbarCopy.copied ? (
                      <Text variant="label" tone="success" aria-hidden="true">
                        ✓
                      </Text>
                    ) : (
                      <NeonIcon name="copy" dither={dither} reducedMotion={reducedMotion} />
                    )}
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label="Toggle filter"
                    aria-pressed={filterEnabled}
                    onClick={() => setFilterEnabled((v) => !v)}
                  >
                    <NeonIcon
                      name="filter"
                      dither={dither}
                      active={filterEnabled}
                      reducedMotion={reducedMotion}
                    />
                  </Button>
                  <Button variant="outline" size="icon" aria-label="Search messages">
                    <NeonIcon name="search" dither={dither} reducedMotion={reducedMotion} />
                  </Button>
                  <Button variant="outline" size="icon-sm" aria-label="Instance settings">
                    <NeonIcon name="settings" dither={dither} reducedMotion={reducedMotion} />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon-xs"
                    aria-label="Toggle sidebar rail"
                    onClick={() => setSidebarCollapsedNote((v) => !v)}
                  >
                    <NeonIcon
                      name="sidebar"
                      dither={dither}
                      active={sidebarCollapsedNote}
                      reducedMotion={reducedMotion}
                    />
                  </Button>
                </div>
                <Text variant="caption">
                  Sync count: {syncCount} · Filter: {filterEnabled ? "active" : "off"} · Copy:{" "}
                  {toolbarCopy.copied ? "copied (swapped to ✓ glyph)" : "ready"}
                </Text>
              </div>

              <div className="flex flex-col gap-2 border-t border-border pt-4">
                <Text variant="label">Primary, secondary outline and destructive actions</Text>
                <div className="flex flex-wrap items-center gap-2">
                  <Button>
                    <NeonIcon name="mail" dither={dither} reducedMotion={reducedMotion} />
                    Compose
                  </Button>
                  <Button variant="outline">
                    <NeonIcon name="globe" dither={dither} reducedMotion={reducedMotion} />
                    Verify domain
                  </Button>
                  <Button variant="destructive">
                    <NeonIcon name="delete" dither={dither} reducedMotion={reducedMotion} />
                    Delete
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Context B: CopyField */}
          <Card>
            <CardHeader>
              <CardTitle>CopyField</CardTitle>
              <CardDescription>
                Proposed Neon icons inside @haku/ui InputGroup primitives, alongside the current
                CopyField for direct comparison.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <NeonCopyField
                label="SMTP host (Neon)"
                value="smtp.haku.example:587"
                dither={dither}
                reducedMotion={reducedMotion}
              />
              <NeonCopyField
                label="API key (Neon secret)"
                value="haku_live_9f8a2c4e1b7d0e3a5c6f89ab"
                secret
                dither={dither}
                reducedMotion={reducedMotion}
              />
              <div className="border-t border-border pt-4">
                <CopyField
                  label="Current @haku/ui CopyField (Remix baseline)"
                  value="haku_live_9f8a2c4e1b7d0e3a5c6f89ab"
                  secret
                />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Context C: Real @haku/ui Sidebar nav */}
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-1">
                <CardTitle>Sidebar navigation</CardTitle>
                <CardDescription>
                  Real @haku/ui Sidebar with active caret ›, count badges and selectable rows.
                  Switch the nav icon size between 16px, 20px and 32px.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Text variant="label">Nav size</Text>
                <SegmentedControl
                  aria-label="Sidebar icon size"
                  value={sidebarScale}
                  onValueChange={(v) => {
                    if (v === "16" || v === "20" || v === "32") setSidebarScale(v);
                  }}
                  options={[
                    { value: "16", label: "16px" },
                    { value: "20", label: "20px" },
                    { value: "32", label: "32px" },
                  ]}
                />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="overflow-hidden border border-border">
              <SidebarProvider className="min-h-0 flex-col md:flex-row">
                <Sidebar
                  collapsible="none"
                  className="w-full border-b border-sidebar-border md:w-sidebar md:border-r md:border-b-0"
                >
                  <SidebarHeader className="flex flex-row items-center justify-between border-b border-sidebar-border p-3">
                    <Text variant="label" tone="foreground">
                      haku. / prod-eu
                    </Text>
                    <Button
                      variant="outline"
                      size="icon-xs"
                      aria-label="Sidebar layout"
                      onClick={() => setSidebarCollapsedNote((v) => !v)}
                    >
                      <NeonIcon
                        name="sidebar"
                        size={16}
                        dither={dither}
                        active={sidebarCollapsedNote}
                        reducedMotion={reducedMotion}
                      />
                    </Button>
                  </SidebarHeader>
                  <SidebarContent className="p-2">
                    <SidebarGroup className="p-1">
                      <SidebarGroupLabel>Console</SidebarGroupLabel>
                      <SidebarMenu>
                        {SIDEBAR_ITEMS.map((item) => {
                          const isActive = item.key === activeNav;
                          return (
                            <SidebarMenuItem key={item.key}>
                              <SidebarMenuButton
                                isActive={isActive}
                                size={sidebarScale === "32" ? "lg" : "default"}
                                onClick={() => setActiveNav(item.key)}
                              >
                                <NeonIcon
                                  name={item.icon}
                                  size={sidebarIconPx}
                                  dither={dither}
                                  active={isActive}
                                  reducedMotion={reducedMotion}
                                  className={sidebarIconClass}
                                />
                                <span>{item.label}</span>
                              </SidebarMenuButton>
                              {item.count !== undefined && (
                                <SidebarMenuBadge>{item.count}</SidebarMenuBadge>
                              )}
                            </SidebarMenuItem>
                          );
                        })}
                      </SidebarMenu>
                    </SidebarGroup>
                  </SidebarContent>
                  <SidebarFooter className="border-t border-sidebar-border p-3">
                    <div className="flex items-center gap-2">
                      <Text render={<span className="inline-flex" />} tone="muted">
                        <NeonIcon name="search" size={16} dither={dither} />
                      </Text>
                      <Text variant="caption">Jump to page (⌘K)</Text>
                    </div>
                  </SidebarFooter>
                </Sidebar>

                {/* Active pane beside the sidebar, proving 32px header + 16px inline harmony */}
                <div className="flex flex-1 flex-col justify-between gap-6 bg-background p-6">
                  <div className="flex items-start gap-4">
                    <div className="flex size-12 shrink-0 items-center justify-center border border-border bg-card">
                      <Text render={<span className="inline-flex" />} tone="foreground">
                        <NeonIcon
                          name={currentNavItem.icon}
                          size={32}
                          dither={dither}
                          active
                          reducedMotion={reducedMotion}
                        />
                      </Text>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Text variant="heading" level={3} size="md">
                        {currentNavItem.label}
                      </Text>
                      <Text variant="muted" size="xs">
                        {currentNavItem.description}
                      </Text>
                    </div>
                  </div>

                  <div className="flex flex-col gap-3 border-t border-border pt-4">
                    <Text variant="caption">
                      Same 16×16 drawing rendered at {sidebarScale}px in the sidebar rail, 32px in
                      this section header and 16px in the inline controls below.
                    </Text>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          refreshSpin.trigger();
                          setSyncCount((c) => c + 1);
                        }}
                      >
                        <NeonIcon
                          name="refresh"
                          dither={dither}
                          active={refreshSpin.spinning}
                          quarterTurns={refreshSpin.quarterTurns}
                          reducedMotion={reducedMotion}
                        />
                        Refresh view
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setFilterEnabled((v) => !v)}
                      >
                        <NeonIcon
                          name="filter"
                          dither={dither}
                          active={filterEnabled}
                          reducedMotion={reducedMotion}
                        />
                        {filterEnabled ? "Filtered" : "All rows"}
                      </Button>
                    </div>
                  </div>
                </div>
              </SidebarProvider>
            </div>
          </CardContent>
        </Card>
      </section>

      <Divider label="decisions" />

      {/* Section 03: Answers to the open questions on #210 */}
      <section className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <Text variant="kicker" level={2} size="sm">
            03 Design decisions
          </Text>
          <Text variant="muted" size="xs">
            Recommendations for the three questions in issue #210.
          </Text>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle>One form, not two</CardTitle>
              <CardDescription>Nav vs inline icons</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Text variant="body" size="xs" className="leading-relaxed">
                Use one 16×16 dithered pixel SVG set across both inline controls (16px–20px) and
                navigation or section headers (20px–32px). Export a single{" "}
                <Text variant="code">{`<Icon name="copy" />`}</Text> from @haku/ui backed by
                drawings in <Text variant="code">src/icons/</Text>, and add a lint rule blocking{" "}
                <Text variant="code">@remixicon/react</Text>.
              </Text>
              <Text variant="muted" size="xs" className="leading-relaxed">
                Keep coverage ASCII art strictly for large illustrations and{" "}
                <Text variant="code">EmptyArt</Text> (64px and above), where character density reads
                as art rather than chrome.
              </Text>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Glyphs first</CardTitle>
              <CardDescription>CommitMono marks vs pixel SVGs</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Text variant="body" size="xs" className="leading-relaxed">
                Yes: any operator that CommitMono already draws cleanly stays text. Reserve pixel
                SVGs for concept nouns and tools that lack an unambiguous character.
              </Text>
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  {TEXT_GLYPHS.map((item) => (
                    <span
                      key={item.glyph}
                      title={item.role}
                      className="inline-flex size-7 items-center justify-center border border-border bg-background"
                    >
                      <Text variant="body" size="sm">
                        {item.glyph}
                      </Text>
                    </span>
                  ))}
                  <StatusGlyph kind="success" />
                  <StatusGlyph kind="error" />
                  <span className="inline-flex h-7 items-center border border-border bg-background px-2">
                    <Spinner />
                  </span>
                </div>
                <Text variant="caption">
                  CommitMono glyphs (› × + ✓ …), StatusGlyph and braille Spinner stay text; pixel
                  SVGs cover copy, search, globe, mail, inbox, eye, sidebar and friends.
                </Text>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Still at rest, quantized on action</CardTitle>
              <CardDescription>Motion and reduced motion</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Text variant="body" size="xs" className="leading-relaxed">
                Icons never animate at rest — no ambient shimmer, sparkle or pulse. Motion happens
                only on explicit interaction or state transitions, and stays quantized to the pixel
                grid:
              </Text>
              <ul className="flex flex-col gap-1.5 pl-4">
                <li className="list-disc">
                  <Text variant="caption">
                    Hover or active selection: 1-step Bayer dither parity shift (contour stays locked
                    to integer pixels).
                  </Text>
                </li>
                <li className="list-disc">
                  <Text variant="caption">
                    Explicit triggers: 4×90° quantized turn on refresh; glyph swap to ✓ on copy.
                  </Text>
                </li>
                <li className="list-disc">
                  <Text variant="caption">
                    Under <Text variant="code">prefers-reduced-motion: reduce</Text>, all phase
                    shifts and turns collapse to an immediate static frame.
                  </Text>
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>
      </section>
    </main>
  );
}
