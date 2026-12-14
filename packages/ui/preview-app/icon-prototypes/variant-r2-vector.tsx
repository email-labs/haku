// PROTOTYPE (#210) round 2, "one vector, two renders" (Sonnet): draw each icon once as an SVG stroke
// drawing (r2-vector/source.ts); build.ts renders it to the large coverage-ASCII grid and to 1-bit
// grids at 16px and 20px (r2-vector/generated.ts). Throwaway: no tests, no abstractions.
import { useState, type ReactNode } from "react";
import { RiEyeLine, RiFileCopyLine, RiSearchLine } from "@remixicon/react";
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
import { EDITED } from "./r2-vector/generated";
import { LargeIcon, PixelIcon, SourceIcon } from "./r2-vector/icons";
import { ICON_NAMES, type IconName } from "./r2-vector/source";

/** The icons the hand-drawn ASCII set already has, by their name there. */
const HAND: Partial<Record<IconName, AsciiIconName>> = {
  search: "search",
  globe: "globe",
  delete: "trash",
  mail: "mail",
  inbox: "inbox",
  settings: "settings",
};

/** An icon coloured by the Text around it: icons draw in currentColor. */
function Ink({
  children,
  tone = "foreground",
}: {
  children: ReactNode;
  tone?: "foreground" | "muted";
}) {
  return (
    <Text render={<span className="inline-flex" />} tone={tone}>
      {children}
    </Text>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return (
    <Text size="xs" tone="muted">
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

/** CopyField's structure with the generated icons, for comparison. The real one still draws Remix. */
function HakuCopyField({
  label,
  value,
  secret = false,
}: {
  label: string;
  value: string;
  secret?: boolean;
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
              <PixelIcon name={revealed ? "eye-off" : "eye"} grid={16} />
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            <PixelIcon name="copy" grid={16} />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

const NAV: { key: string; label: string; icon: IconName; count?: number }[] = [
  { key: "inbox", label: "Inbox", icon: "inbox", count: 38 },
  { key: "sent", label: "Sent", icon: "mail" },
  { key: "domains", label: "Domains", icon: "globe", count: 4 },
  { key: "search", label: "Search", icon: "search" },
  { key: "filters", label: "Filters", icon: "filter", count: 2 },
  { key: "settings", label: "Settings", icon: "settings" },
];

/** A real Sidebar, held inside a box: a transformed parent becomes the containing block of its fixed panel. */
function NavDemo({ large, title }: { large: boolean; title: string }) {
  const [active, setActive] = useState("inbox");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Muted>{title}</Muted>
      <div className="relative h-[28rem] transform-gpu overflow-hidden border border-border">
        <Text render={<SidebarProvider className="h-full min-h-0" />} size="sm">
          <Sidebar className="absolute! h-full!">
            <SidebarHeader className="p-4">
              <span className="px-2 pt-1 font-bold">haku.</span>
            </SidebarHeader>
            <SidebarContent className="px-2">
              <SidebarGroup>
                <SidebarGroupLabel>Instance</SidebarGroupLabel>
                <SidebarMenu>
                  {NAV.map((e) => (
                    <SidebarMenuItem key={e.key}>
                      <SidebarMenuButton
                        size={large ? "lg" : "default"}
                        isActive={active === e.key}
                        onClick={() => setActive(e.key)}
                      >
                        {large ? (
                          <LargeIcon name={e.icon} size={56} />
                        ) : (
                          <PixelIcon name={e.icon} grid={20} />
                        )}
                        <span>{e.label}</span>
                      </SidebarMenuButton>
                      {e.count !== undefined && <SidebarMenuBadge>{e.count}</SidebarMenuBadge>}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            </SidebarContent>
          </Sidebar>
          <SidebarInset className="min-w-0 p-4">
            <Muted>One row is active; the others rest.</Muted>
          </SidebarInset>
        </Text>
      </div>
    </div>
  );
}

const editedCount = (grid: 16 | 20) =>
  ICON_NAMES.reduce((n, name) => n + (EDITED[grid][name]?.length ?? 0), 0);
const editedIcons = (grid: 16 | 20) =>
  ICON_NAMES.filter((name) => (EDITED[grid][name]?.length ?? 0) > 0).length;

export function VariantR2Vector() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 bg-background px-4 py-8 md:px-10">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>One vector, two renders</PageHeaderTitle>
            <PageHeaderDescription>
              Variant r2-vector for #210: each icon is drawn once as SVG strokes. A script renders
              the large coverage-ASCII grid and the 1-bit 16px and 20px grids from that one drawing.
            </PageHeaderDescription>
          </div>
        </PageHeaderRow>
      </PageHeader>

      <Section title="How these are made">
        <div className="grid max-w-5xl gap-6 md:grid-cols-3">
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              The method
            </Text>
            <Text size="sm">
              An icon is a few strokes on a 24-unit square (lines, circles, arcs, curves, one
              knock-out), all 1.7 units wide. <code>build.ts</code> reads them twice. The large form
              samples every ASCII cell 8 × 8 times and writes how much of it the stroke covers, as
              one base-36 character: the format of <code>coverage.ts</code>. The small form scales
              to 16 or 20 pixels, snaps every point to a pixel centre (ties go towards the middle,
              so margins match), draws straight edges as one-pixel lines and curves as the pixels
              nearest the curve, and drops the corner of each stair step. Nothing is drawn twice.
            </Text>
          </div>
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              Cost of a 13th icon
            </Text>
            <Text size="sm">
              Draw it in <code>source.ts</code> (a few lines of shapes, about the size of an SVG
              icon), run <code>bun build.ts</code>, and check the loupe below. Large form: free,
              nothing to tune. Small forms: free when the snapping lands. When it does not there are
              three escapes, each a few lines: a hand edit of single pixels in{" "}
              <code>overrides.ts</code>, a simpler drawing for one size beside the main one (
              <code>at</code>), or <code>mirror</code> for icons that must be symmetric. In this
              set: {editedCount(16)} edited pixels across {editedIcons(16)} icon at 16px,{" "}
              {editedCount(20)} across {editedIcons(20)} icon at 20px, one simpler 16px drawing
              (eye-off) and one mirrored icon pair (eye). Expect five minutes for a simple icon and
              twenty for a dense one, because most of the time goes on judging 16px, not drawing.
            </Text>
          </div>
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              Where it breaks
            </Text>
            <Text size="sm">
              Dense shapes. At 20px the gear is lumpy and the globe&apos;s meridian crowds the ring
              at both sizes, because a one-pixel stroke on a curve has no room to be smooth. Even
              sizes cannot centre a one-pixel line, so the globe&apos;s equator and the sidebar
              divider sit half a pixel off centre, and the eye needs <code>mirror</code> to come out
              symmetric. Anything with a knock-out (the eye-off slash) loses pixels it cannot spare.
              The large form follows the SVG exactly, so it cannot carry the hand-tuned shading of
              the existing grids (compare the last column): it is clean but flatter. A 13th icon
              with fine detail (a gear, a fingerprint) would need the hand edits.
            </Text>
          </div>
        </div>
      </Section>

      <Section title="The twelve icons: one source, every render">
        <div className="overflow-x-auto border border-border">
          <div className="grid min-w-[56rem] grid-cols-[6rem_5rem_5rem_5rem_6rem_1fr_1fr] items-end gap-4 border-b border-border px-4 py-2">
            <Muted>Name</Muted>
            <Muted>Source SVG</Muted>
            <Muted>SVG at 16, unhinted</Muted>
            <Muted>1-bit 16</Muted>
            <Muted>1-bit 20</Muted>
            <Muted>Large, generated</Muted>
            <Muted>Large, hand-drawn (where it exists)</Muted>
          </div>
          {ICON_NAMES.map((n) => (
            <div
              key={n}
              className="grid min-w-[56rem] grid-cols-[6rem_5rem_5rem_5rem_6rem_1fr_1fr] items-center gap-4 border-b border-border px-4 py-3 last:border-b-0"
            >
              <Text size="xs">{n}</Text>
              <Ink>
                <SourceIcon name={n} size={48} />
              </Ink>
              <Ink>
                <SourceIcon name={n} size={16} />
              </Ink>
              <Ink>
                <PixelIcon name={n} grid={16} />
              </Ink>
              <Ink>
                <PixelIcon name={n} grid={20} />
              </Ink>
              <Ink>
                <LargeIcon name={n} size={126} />
              </Ink>
              <Ink>
                {HAND[n] ? <AsciiIcon name={HAND[n]} size={126} /> : <Muted>none yet</Muted>}
              </Ink>
            </div>
          ))}
        </div>
        <Muted>
          Each row is read from the same entry in source.ts. The unhinted SVG at 16 is what the
          drawing looks like if the browser anti-aliases it instead of the script snapping it.
        </Muted>
      </Section>

      <Section title="One family: the whole set at each size">
        <div className="flex flex-col gap-6 border border-border p-4">
          <div className="flex flex-wrap items-center gap-6">
            <Muted>1-bit 16</Muted>
            {ICON_NAMES.map((n) => (
              <Ink key={n}>
                <PixelIcon name={n} grid={16} />
              </Ink>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Muted>1-bit 20</Muted>
            {ICON_NAMES.map((n) => (
              <Ink key={n}>
                <PixelIcon name={n} grid={20} />
              </Ink>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Muted>Large 64</Muted>
            {ICON_NAMES.map((n) => (
              <Ink key={n}>
                <LargeIcon name={n} size={64} />
              </Ink>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Muted>Muted 16</Muted>
            {ICON_NAMES.map((n) => (
              <Ink key={n} tone="muted">
                <PixelIcon name={n} grid={16} />
              </Ink>
            ))}
          </div>
        </div>
      </Section>

      <Section title="Under the loupe: the small grids at 8 ×">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {ICON_NAMES.map((n) => (
            <div key={n} className="flex flex-col gap-3 border border-border p-4">
              <Text size="xs">{n}</Text>
              <div className="flex items-start gap-4">
                <Ink>
                  <PixelIcon name={n} grid={16} scale={8} marks />
                </Ink>
                <Ink>
                  <PixelIcon name={n} grid={20} scale={6} marks />
                </Ink>
              </div>
              <Muted>
                {(EDITED[16][n]?.length ?? 0) + (EDITED[20][n]?.length ?? 0) === 0
                  ? "No hand edits."
                  : `Hand edits: ${EDITED[16][n]?.length ?? 0} at 16, ${EDITED[20][n]?.length ?? 0} at 20 (outlined).`}
              </Muted>
            </div>
          ))}
        </div>
      </Section>

      <Section title="In context: outline icon button">
        <div className="grid gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-3">
            <Muted>Remix, today</Muted>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="icon" aria-label="Copy">
                <RiFileCopyLine />
              </Button>
              <Button variant="outline" size="icon" aria-label="Search">
                <RiSearchLine />
              </Button>
              <Button variant="outline" size="icon" aria-label="Show">
                <RiEyeLine />
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <Muted>Generated, 16px and 20px</Muted>
            <div className="flex flex-wrap items-center gap-3">
              {(["copy", "search", "eye", "refresh", "filter"] as const).map((n) => (
                <Button key={n} variant="outline" size="icon" aria-label={n}>
                  <PixelIcon name={n} grid={16} />
                </Button>
              ))}
              {(["copy", "search", "eye", "refresh", "filter"] as const).map((n) => (
                <Button key={`${n}-20`} variant="outline" size="icon-lg" aria-label={n}>
                  <PixelIcon name={n} grid={20} />
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm">
                <PixelIcon name="refresh" grid={16} />
                Refresh
              </Button>
              <Button variant="outline" size="sm">
                <PixelIcon name="delete" grid={16} />
                Delete
              </Button>
              <Button variant="outline">
                <PixelIcon name="mail" grid={16} />
                Compose
              </Button>
            </div>
          </div>
        </div>
      </Section>

      <Section title="In context: CopyField">
        <div className="grid gap-6 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <Muted>Real CopyField (still Remix inside)</Muted>
            <CopyField label="SMTP host" value="smtp.haku.example" />
            <CopyField label="API key" value="hk_live_9f2c41d0a7b3" secret />
          </div>
          <div className="flex flex-col gap-4">
            <Muted>Same structure, generated 16px icons</Muted>
            <HakuCopyField label="SMTP host" value="smtp.haku.example" />
            <HakuCopyField label="API key" value="hk_live_9f2c41d0a7b3" secret />
          </div>
        </div>
      </Section>

      <Section title="In context: Sidebar">
        <div className="grid gap-6 lg:grid-cols-2">
          <NavDemo large={false} title="Rows with the 20px 1-bit icons" />
          <NavDemo large title="Rows with the large generated ASCII icons (size lg)" />
        </div>
      </Section>
    </div>
  );
}
