// PROTOTYPE (#210), Sonnet's variant: 1-bit pixel SVG on a 16-grid, with the 4x4 dither as a second layer.
// Throwaway: no tests, no abstractions. Drawings live in ./sonnet/icons.tsx.
import { useEffect, useState, type ReactNode } from "react";
import { RiEyeLine, RiFileCopyLine, RiRefreshLine, RiSearchLine } from "@remixicon/react";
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
import { ICON_CSS, ICON_NAMES, SonnetIcon, type SonnetIconName } from "./sonnet/icons";

/** An icon coloured by the Text around it: icons draw in currentColor. */
function Ink({ children, tone = "foreground" }: { children: ReactNode; tone?: "foreground" | "muted" }) {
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

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** CopyField's structure with Haku's icons, for comparison. The real one still draws Remix. */
function HakuCopyField({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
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
              <SonnetIcon name={revealed ? "eye-off" : "eye"} />
            </InputGroupButton>
          )}
          <InputGroupButton
            size="icon-xs"
            aria-label={copied ? "Copied" : `Copy ${noun}`}
            onClick={() => void copy(value)}
          >
            <SonnetIcon name={copied ? "check" : "copy"} />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

const NAV: { key: string; label: string; icon: SonnetIconName; count?: number }[] = [
  { key: "inbox", label: "Inbox", icon: "inbox", count: 38 },
  { key: "sent", label: "Sent", icon: "mail" },
  { key: "domains", label: "Domains", icon: "globe", count: 4 },
  { key: "search", label: "Search", icon: "search" },
  { key: "filters", label: "Filters", icon: "filter", count: 2 },
  { key: "settings", label: "Settings", icon: "settings" },
];

/** A real Sidebar, held inside a box: a transformed parent becomes the containing block of its fixed panel. */
function NavDemo({ size, title }: { size: 16 | 32; title: string }) {
  const [active, setActive] = useState("inbox");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Muted>{title}</Muted>
      <div className="relative h-96 transform-gpu overflow-hidden border border-border">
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
                        size={size === 32 ? "lg" : "default"}
                        isActive={active === e.key}
                        onClick={() => setActive(e.key)}
                      >
                        {/* Remounting on becoming active replays the one-shot draw-in. */}
                        <SonnetIcon
                          key={active === e.key ? "on" : "off"}
                          name={e.icon}
                          size={size}
                          motion={active === e.key ? "draw" : undefined}
                        />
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
            <Muted>Pick a row: the icon scans in once, row by row.</Muted>
          </SidebarInset>
        </Text>
      </div>
    </div>
  );
}

export function VariantSonnet() {
  const reduced = useReducedMotion();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setBusy(false), 2400);
    return () => clearTimeout(t);
  }, [busy]);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 bg-background px-4 py-8 md:px-10">
      {/* The page shell is not a design-system thing: this stylesheet only carries the two keyframes. */}
      <style>{ICON_CSS}</style>

      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Pixel icons, one drawing</PageHeaderTitle>
            <PageHeaderDescription>
              Variant sonnet for #210: 1-bit SVG on a 16-grid, with the 4x4 dither as a second layer.
            </PageHeaderDescription>
          </div>
        </PageHeaderRow>
      </PageHeader>

      <Section title="Approach">
        <div className="flex max-w-3xl flex-col gap-3">
          <Text size="sm">
            Variants 3 and 4 merged into one. Each icon is drawn once, as sixteen strings of text, the way
            Skeleton and BarChart are built from cells. Layer one is the 1-bit outline: square pixels, one pixel
            thick, nothing but currentColor. Layer two is the ordered 4x4 dither, flood-filled into the
            enclosed areas (the flap of the envelope, the lens, the gear body, the sidebar panel). The outline
            stands on its own at 16px; the dither only switches on from about 24px, where a cell is two device
            pixels and reads as texture instead of noise.
          </Text>
          <Text size="sm" tone="muted">
            Why not ASCII coverage or box-drawing: a glyph grid cannot keep a 1px stroke at 16px, and CommitMono
            box characters join differently at every size. A pixel grid is the same drawing at every size, it
            matches the dithered components already in the library, and it scales only by whole numbers: 16 and
            32 are crisp, 20 is not (look at the third column below). So the rule is two sizes, not three.
          </Text>
        </div>
      </Section>

      <Section title="The twelve icons">
        <div className="border border-border">
          <div className="grid grid-cols-5 items-end gap-4 border-b border-border px-4 py-2">
            <Muted>Name</Muted>
            <Muted>16, inline</Muted>
            <Muted>20, scaled 1.25×</Muted>
            <Muted>32, outline only</Muted>
            <Muted>32, with dither</Muted>
          </div>
          {ICON_NAMES.map((n) => (
            <div key={n} className="grid grid-cols-5 items-center gap-4 border-b border-border px-4 py-3 last:border-b-0">
              <Text size="xs">{n}</Text>
              <Ink>
                <SonnetIcon name={n} size={16} />
              </Ink>
              <Ink>
                <SonnetIcon name={n} size={20} />
              </Ink>
              <Ink>
                <SonnetIcon name={n} size={32} dither={false} />
              </Ink>
              <Ink>
                <SonnetIcon name={n} size={32} dither />
              </Ink>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-4">
          <Muted>Muted tone:</Muted>
          {ICON_NAMES.map((n) => (
            <Ink key={n} tone="muted">
              <SonnetIcon name={n} size={16} />
            </Ink>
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
              <Button variant="outline" size="sm">
                <RiRefreshLine />
                Refresh
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <Muted>Haku pixel icons, 16px</Muted>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="icon" aria-label="Copy">
                <SonnetIcon name="copy" />
              </Button>
              <Button variant="outline" size="icon" aria-label="Search">
                <SonnetIcon name="search" />
              </Button>
              <Button variant="outline" size="icon" aria-label="Show">
                <SonnetIcon name="eye" />
              </Button>
              <Button variant="outline" size="sm" onClick={() => setBusy(true)} disabled={busy}>
                <SonnetIcon name="refresh" motion={busy ? "turn" : undefined} />
                {busy ? "Refreshing…" : "Refresh"}
              </Button>
              <Button variant="outline" size="sm">
                <SonnetIcon name="delete" />
                Delete
              </Button>
            </div>
            <Muted>
              {reduced
                ? "Reduced motion is on: Refresh holds still and the label carries the state."
                : "Refresh turns in quarter steps while busy; with reduced motion on it holds still."}
            </Muted>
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
            <Muted>Same structure, Haku icons (copy turns into check)</Muted>
            <HakuCopyField label="SMTP host" value="smtp.haku.example" />
            <HakuCopyField label="API key" value="hk_live_9f2c41d0a7b3" secret />
          </div>
        </div>
      </Section>

      <Section title="In context: Sidebar">
        <div className="grid gap-6 lg:grid-cols-2">
          <NavDemo size={16} title="Rows at 16: outline only" />
          <NavDemo size={32} title="Rows at 32 (size lg): outline and dither" />
        </div>
      </Section>

      <Section title="Answers">
        <dl className="grid max-w-3xl gap-6">
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              One form or two?
            </Text>
            <Text size="sm">
              One drawing, two sizes. The 16-grid source is shared; inline use (buttons, CopyField, ledger
              rows) shows the 16px outline only, and navigation or empty states show it at 32px with the dither
              layer on. That is a rendering option, not a second set to draw and keep in step. I would not ship
              20px at all: it is the one size where the grid breaks.
            </Text>
          </div>
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              Glyphs first?
            </Text>
            <Text size="sm">
              Yes, wherever the design already has the character: › for the caret and Collapsible, × for
              close, + for add, … for more and for pending labels, [✓] and friends through StatusGlyph.
              Those are text, so they cost nothing and follow the font. The pixel set is only for objects the
              font cannot spell: copy, search, refresh, globe, delete, mail, inbox, settings, filter, eye,
              eye-off, sidebar. The copy button's check could be the ✓ glyph too; I drew a 13th icon only to
              show the swap in pixels.
            </Text>
          </div>
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              Motion
            </Text>
            <Text size="sm">
              Only two moves. A navigation icon scans in once, row by row in eight steps, when its row becomes
              active (the › caret already marks it, so this is a flourish and never the only signal). Refresh
              turns in quarter steps while work runs. Hover never moves anything, and inline icons are static.
              Both moves sit behind prefers-reduced-motion: no-preference in the stylesheet, so under reduced
              motion nothing moves: the active row is still marked by the caret and background, and a busy
              Refresh says Refreshing… in its label.
            </Text>
          </div>
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              Costs to know
            </Text>
            <Text size="sm" tone="muted">
              Pixel icons need pixel sizes. The sidebar sets [&_svg]:size-4 and buttons svg-3 in rem, which
              is 18px and 13.5px with the 112.5% root, so an Icon must set its own width and height in whole
              multiples of 16 (the inline style here wins over those rules). The 16px strokes are heavier than
              Remix&apos;s 1.5px outlines; that is the character, but it makes dense toolbars loud.
            </Text>
          </div>
        </dl>
      </Section>
    </div>
  );
}
