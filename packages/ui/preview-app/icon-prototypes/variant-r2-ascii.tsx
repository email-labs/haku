// PROTOTYPE (#210), round 2, r2-ascii: keep icons ASCII at every size by extending the
// coverage.ts renderer with reduced character sets (quadrant blocks & braille dots) at 16px/20px.
import { useState, type ReactNode } from "react";
import { Button } from "@haku/ui/components/button";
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

import { LargeCoverageIcon, SmallAsciiIcon } from "./r2-ascii/renderer";
import {
  CHARSET_SPECS,
  EXISTING_ASCII_MAP,
  PROTOTYPE_ICON_NAMES,
  deriveSmallGrid,
  type PrototypeIconName,
  type SmallCharset,
} from "./r2-ascii/small-grid";

const CHARSETS: readonly SmallCharset[] = ["quadrant", "braille", "ramp"];

const CHARSET_OPTIONS = CHARSETS.map((c) => ({
  value: c,
  label: CHARSET_SPECS[c].shortLabel,
}));

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <Text variant="kicker" level={2} size="xs">
          {title}
        </Text>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Real @haku/ui InputGroup CopyField using our derived small ASCII icons. */
function AsciiCopyField({
  label,
  value,
  secret = false,
  charset,
  size = 16,
}: {
  label: string;
  value: string;
  secret?: boolean;
  charset: SmallCharset;
  size?: 16 | 20;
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
          value={masked ? "•".repeat(Math.min(value.length, 28)) : value}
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
              <SmallAsciiIcon
                name={revealed ? "eye-off" : "eye"}
                charset={charset}
                size={size}
                active={revealed}
              />
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            <SmallAsciiIcon
              name={copied ? "check" : "copy"}
              charset={charset}
              size={size}
              active={copied}
            />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

type NavEntry = {
  key: string;
  label: string;
  icon: PrototypeIconName;
  count?: number;
  blurb: string;
};

const NAV: readonly NavEntry[] = [
  { key: "inbox", label: "Inbox", icon: "inbox", count: 38, blurb: "Mail that has arrived." },
  { key: "mail", label: "Sent mail", icon: "mail", blurb: "Outbound messages and queues." },
  {
    key: "domains",
    label: "Domains",
    icon: "globe",
    count: 4,
    blurb: "Sending domains and DNS records.",
  },
  { key: "search", label: "Search", icon: "search", blurb: "Query messages across mailboxes." },
  { key: "filters", label: "Filters", icon: "filter", count: 2, blurb: "Inbound routing rules." },
  { key: "settings", label: "Settings", icon: "settings", blurb: "Instance configuration." },
];

export function VariantR2Ascii() {
  const [charset, setCharset] = useState<SmallCharset>("quadrant");
  const [activeNav, setActiveNav] = useState<string>("inbox");
  const [inspected, setInspected] = useState<PrototypeIconName>("mail");
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const currentNav = NAV.find((n) => n.key === activeNav) ?? NAV[0]!;
  const inspectedQuad = deriveSmallGrid(inspected, "quadrant");
  const inspectedBraille = deriveSmallGrid(inspected, "braille");

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 py-8 pb-16 md:px-8">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Small ASCII: one coverage field, reduced charsets</PageHeaderTitle>
            <PageHeaderDescription>
              Every icon stays CommitMono text from 16px to 72px: small sizes box-resample the
              14×20 coverage.ts grid into quadrant blocks or braille dots instead of bailing out to
              squares.
            </PageHeaderDescription>
          </div>
        </PageHeaderRow>
      </PageHeader>

      {/* Top technical brief: how, cost, where it breaks */}
      <div className="grid grid-cols-1 gap-4 border border-border bg-card p-4 md:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Text variant="kicker" level={2} size="xs">
            How they are made
          </Text>
          <Text variant="muted" size="xs">
            Six icons reuse ascii-icons/coverage.ts directly; the six missing ones are rasterized
            into the same 14×20 base-36 coverage format from 24×24 strokes. CommitMono already
            ships all 32 block elements and all 256 braille patterns, so small sizes derive 8×5
            quadrant (16×10 sub-cells) and 6×3 braille (12×12 dots) grids directly from the
            coverage matrix with zero hand-drawn small art.
          </Text>
        </div>

        <div className="flex flex-col gap-1.5">
          <Text variant="kicker" level={2} size="xs">
            Cost of a 13th icon
          </Text>
          <Text variant="muted" size="xs">
            One 24×24 geometric stroke description in generate-coverage.ts (~10 lines, ~5 minutes),
            run once with bun to emit one 14-row base-36 entry (plus an optional motion transform).
            Quadrant, braille, 16px, 20px, and large coverage-ASCII views all update automatically
            from that single grid.
          </Text>
        </div>

        <div className="flex flex-col gap-1.5">
          <Text variant="kicker" level={2} size="xs">
            Where it breaks
          </Text>
          <Text variant="muted" size="xs">
            Quadrant blocks (8×5) hold up cleanly at 16px and 20px, though dense strokes from
            coverage.ts (globe meridian, settings teeth) stay chunkier than hand-tuned 16px vectors.
            Braille (6×3, 12×12 dots) preserves holes and reads well at 20px, but at 16px each dot
            shrinks below 1 CSS px and anti-aliases to low-contrast grey. Canvas text also needs
            transitionend repaints inside CSS-transitioning buttons to track currentColor.
          </Text>
        </div>
      </div>

      {/* Actual-size density strip: fast side-by-side legibility test */}
      <Section title="Actual-size strip (16px and 20px)">
        <div className="flex flex-col gap-3 border border-border bg-card p-4">
          {CHARSETS.map((cs) => (
            <div
              key={cs}
              className="grid grid-cols-1 items-center gap-3 border-b border-border pb-3 last:border-b-0 last:pb-0 md:grid-cols-split"
            >
              <div className="flex flex-col gap-0.5">
                <Text variant="label" size="xs">
                  {CHARSET_SPECS[cs].label}
                </Text>
                <Text variant="muted" size="xs">
                  {CHARSET_SPECS[cs].note}
                </Text>
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <Text variant="code" size="xs" tone="muted" className="w-10 shrink-0">
                    16px
                  </Text>
                  <Text
                    render={<div className="flex flex-wrap items-center gap-3" />}
                    tone="foreground"
                  >
                    {PROTOTYPE_ICON_NAMES.map((name) => (
                      <span
                        key={name}
                        title={`${name} (${cs}, 16px)`}
                        className="inline-flex items-center justify-center"
                      >
                        <SmallAsciiIcon name={name} charset={cs} size={16} />
                      </span>
                    ))}
                  </Text>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Text variant="code" size="xs" tone="muted" className="w-10 shrink-0">
                    20px
                  </Text>
                  <Text
                    render={<div className="flex flex-wrap items-center gap-3" />}
                    tone="foreground"
                  >
                    {PROTOTYPE_ICON_NAMES.map((name) => (
                      <span
                        key={name}
                        title={`${name} (${cs}, 20px)`}
                        className="inline-flex items-center justify-center"
                      >
                        <SmallAsciiIcon name={name} charset={cs} size={20} />
                      </span>
                    ))}
                  </Text>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* All 12 icons: large coverage ASCII next to small quadrant, braille, and ramp */}
      <Section title="All 12 icons: family comparison (large 56px vs small 16px & 20px)">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PROTOTYPE_ICON_NAMES.map((name) => {
            const fromExisting = Boolean(EXISTING_ASCII_MAP[name]);
            const isSelected = inspected === name;
            return (
              <div
                key={name}
                className={
                  isSelected
                    ? "flex flex-col gap-3 border border-foreground bg-card p-3"
                    : "flex flex-col gap-3 border border-border bg-card p-3"
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setInspected(name)}
                    className="cursor-pointer text-left"
                  >
                    <Text variant="label" size="xs">
                      {name}
                    </Text>
                  </button>
                  <Text variant="code" size="xs" tone="muted">
                    {fromExisting ? "coverage.ts" : "generated"}
                  </Text>
                </div>

                <div className="flex items-center justify-between gap-4">
                  {/* Large coverage-ASCII family anchor (reuses AsciiIcon when present) */}
                  <div className="flex flex-col items-center gap-1 border border-border bg-background p-2">
                    <Text render={<div className="inline-flex" />} tone="foreground">
                      <LargeCoverageIcon name={name} size={56} />
                    </Text>
                    <Text variant="caption" size="xs" tone="muted">
                      large 56px
                    </Text>
                  </div>

                  {/* Small derived character sets at exact 16px and 20px */}
                  <div className="flex flex-1 flex-col gap-2">
                    {CHARSETS.map((cs) => (
                      <div key={cs} className="flex items-center justify-between gap-2">
                        <Text variant="caption" size="xs" tone="muted" className="w-20 shrink-0">
                          {CHARSET_SPECS[cs].shortLabel}
                        </Text>
                        <div className="flex items-center gap-3">
                          <Text
                            render={
                              <span className="inline-flex items-center justify-center border border-border bg-background p-1" />
                            }
                            tone="foreground"
                          >
                            <SmallAsciiIcon name={name} charset={cs} size={16} />
                          </Text>
                          <Text
                            render={
                              <span className="inline-flex items-center justify-center border border-border bg-background p-1" />
                            }
                            tone="foreground"
                          >
                            <SmallAsciiIcon name={name} charset={cs} size={20} />
                          </Text>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Raw character proof for the inspected icon */}
        <div className="grid grid-cols-1 gap-4 border border-border bg-card p-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Text variant="kicker" level={3} size="xs">
              Derived quadrant glyphs ({inspected})
            </Text>
            <Text
              render={
                <pre className="border border-border bg-background p-3 leading-none select-all" />
              }
              size="sm"
            >
              {inspectedQuad.lines.join("\n")}
            </Text>
          </div>
          <div className="flex flex-col gap-2">
            <Text variant="kicker" level={3} size="xs">
              Derived braille glyphs ({inspected})
            </Text>
            <Text
              render={
                <pre className="border border-border bg-background p-3 leading-none select-all" />
              }
              size="sm"
            >
              {inspectedBraille.lines.join("\n")}
            </Text>
          </div>
        </div>
      </Section>

      {/* Real @haku/ui components in context */}
      <Section
        title="In context: @haku/ui buttons, copy field, and sidebar"
        action={
          <div className="flex items-center gap-2">
            <Text variant="caption" size="xs" tone="muted">
              Small charset:
            </Text>
            <SegmentedControl
              aria-label="Small icon character set"
              value={charset}
              onValueChange={(v) => setCharset(v as SmallCharset)}
              options={CHARSET_OPTIONS}
            />
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Outline icon buttons & CopyField */}
          <div className="flex flex-col gap-6 border border-border bg-card p-4">
            <div className="flex flex-col gap-2">
              <Text variant="kicker" level={3} size="xs">
                Outline icon buttons (16px &amp; 20px)
              </Text>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="icon" aria-label="Search">
                  <SmallAsciiIcon name="search" charset={charset} size={16} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Refresh">
                  <SmallAsciiIcon name="refresh" charset={charset} size={16} />
                </Button>
                <Button variant="outline" size="icon" aria-label="Filter">
                  <SmallAsciiIcon name="filter" charset={charset} size={16} />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Toggle sidebar"
                  aria-pressed={sidebarOpen}
                  onClick={() => setSidebarOpen((o) => !o)}
                >
                  <SmallAsciiIcon
                    name="sidebar"
                    charset={charset}
                    size={16}
                    active={sidebarOpen}
                  />
                </Button>
                <Button variant="outline" size="icon-lg" aria-label="Settings (20px)">
                  <SmallAsciiIcon name="settings" charset={charset} size={20} />
                </Button>
                <Button variant="outline">
                  <SmallAsciiIcon name="refresh" charset={charset} size={16} />
                  <span>Sync DNS</span>
                </Button>
                <Button variant="destructive">
                  <SmallAsciiIcon name="delete" charset={charset} size={16} />
                  <span>Delete</span>
                </Button>
              </div>
              <Text variant="muted" size="xs">
                Icon-only outline buttons use exact 16px (and 20px in icon-lg) in currentColor,
                including destructive tone.
              </Text>
            </div>

            <div className="flex flex-col gap-4 border-t border-border pt-4">
              <Text variant="kicker" level={3} size="xs">
                Copy field (copy, eye, eye-off, check)
              </Text>
              <AsciiCopyField
                label="SMTP host"
                value="smtp.eu-west.haku.internal:587"
                charset={charset}
                size={16}
              />
              <AsciiCopyField
                label="API key"
                value="hk_live_9f4b2c8e1d7a6035e81f2a9c4b0e"
                secret
                charset={charset}
                size={16}
              />
            </div>
          </div>

          {/* Real Sidebar nav with large coverage-ASCII icons and one active row */}
          <div className="flex flex-col gap-2">
            <div className="relative h-96 transform-gpu overflow-hidden border border-border">
              <Text render={<SidebarProvider className="h-full min-h-0" />} size="sm">
                <Sidebar className="absolute! h-full!">
                  <SidebarHeader className="p-4">
                    <div className="flex items-center justify-between px-2 pt-1">
                      <Text variant="label" size="sm" className="font-bold">
                        haku.
                      </Text>
                      <Text render={<span className="inline-flex" />} tone="muted">
                        <SmallAsciiIcon name="sidebar" charset={charset} size={16} />
                      </Text>
                    </div>
                  </SidebarHeader>
                  <SidebarContent className="px-2">
                    <SidebarGroup>
                      <SidebarGroupLabel>Instance</SidebarGroupLabel>
                      <SidebarMenu>
                        {NAV.map((item) => {
                          const isActive = activeNav === item.key;
                          return (
                            <SidebarMenuItem key={item.key}>
                              <SidebarMenuButton
                                size="lg"
                                isActive={isActive}
                                onClick={() => setActiveNav(item.key)}
                              >
                                <LargeCoverageIcon
                                  name={item.icon}
                                  size={36}
                                  active={isActive}
                                  shimmer={isActive}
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
                </Sidebar>

                <SidebarInset className="min-w-0 bg-background p-4">
                  <div className="flex flex-col gap-4">
                    <div className="flex items-center gap-4 border-b border-border pb-4">
                      <Text render={<div className="inline-flex" />} tone="foreground">
                        <LargeCoverageIcon
                          key={currentNav.key}
                          name={currentNav.icon}
                          size={64}
                          active
                          shimmer
                        />
                      </Text>
                      <div className="flex min-w-0 flex-col gap-1">
                        <Text variant="heading" level={3} size="md">
                          {currentNav.label}
                        </Text>
                        <Text variant="muted" size="xs">
                          {currentNav.blurb}
                        </Text>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="icon-sm" aria-label="Search view">
                        <SmallAsciiIcon name="search" charset={charset} size={16} />
                      </Button>
                      <Button variant="outline" size="icon-sm" aria-label="Filter view">
                        <SmallAsciiIcon name="filter" charset={charset} size={16} />
                      </Button>
                      <Button variant="outline" size="icon-sm" aria-label="Refresh view">
                        <SmallAsciiIcon name="refresh" charset={charset} size={16} />
                      </Button>
                      <Button variant="outline" size="icon-sm" aria-label="Copy link">
                        <SmallAsciiIcon name="copy" charset={charset} size={16} />
                      </Button>
                    </div>

                    <Text variant="muted" size="xs">
                      Sidebar rows and header use large coverage-ASCII (reusing AsciiIcon); toolbar
                      actions beside them use the derived {CHARSET_SPECS[charset].shortLabel} set
                      at 16px.
                    </Text>
                  </div>
                </SidebarInset>
              </Text>
            </div>
          </div>
        </div>
      </Section>
    </div>
  );
}
