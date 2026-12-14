// PROTOTYPE (#210) round 2, "icon font on the pixel grid" (Sonnet): two WOFF2 fonts, one per size,
// built by r2-font-sonnet/build.py from one set of drawings. Small icons are text glyphs in the
// Private Use Area; the large form is coverage ASCII. Throwaway: no tests, no abstractions.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@haku/ui/components/sidebar";
import { Text } from "@haku/ui/components/text";
import { AsciiIcon } from "../ascii-icons/ascii-icon";
import type { AsciiIconName } from "../ascii-icons/coverage";
import { COVERAGE, GLYPH } from "./r2-font-sonnet/generated";
import { PixelIcon } from "./r2-vector/icons";
import "./r2-font-sonnet/specimen.css";

type Name = keyof typeof GLYPH;

/** The icons the hand-drawn ASCII set already has, by their name there. */
const HAND: Partial<Record<Name, AsciiIconName>> = {
  search: "search",
  globe: "globe",
  delete: "trash",
  mail: "mail",
  inbox: "inbox",
  settings: "settings",
};

const SPECIMENS: readonly [Name, string][] = [
  ["copy", "Copy"],
  ["search", "Search"],
  ["refresh", "Refresh"],
  ["globe", "Globe"],
  ["delete", "Delete"],
  ["mail", "Mail"],
  ["inbox", "Inbox"],
  ["settings", "Settings"],
  ["filter", "Filter"],
  ["eye", "Eye"],
  ["eye-off", "Eye off"],
  ["sidebar", "Sidebar"],
];

/** An icon glyph at exactly 16 or 20 px; it draws in the current colour and sits on the text baseline. */
function Glyph({
  name,
  size,
  flush = false,
  box = false,
}: {
  name: Name;
  size: 16 | 20;
  /** Take back the glyph's 2px side bearings, for a flex row with a gap. */
  flush?: boolean;
  /** Its own box, for centring in a button. */
  box?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      data-size={size}
      className={`hk-glyph${flush ? " hk-glyph-flush" : ""}${box ? " hk-glyph-box" : ""}`}
    >
      {GLYPH[name]}
    </span>
  );
}

/** The 20 x 14 coverage grid of a drawing as characters on a canvas, in the style of the AsciiIcon. */
const RAMP = [" ", " ", ".", ".", ":", ":", "+", "+", "*", "@"];
function Coverage({ name, size = 56 }: { name: Name; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const draw = () => {
      const s = window.devicePixelRatio * (size / 126);
      canvas.width = 140 * s;
      canvas.height = 140 * s;
      ctx.setTransform(s, 0, 0, s, 0, 0);
      ctx.clearRect(0, 0, 140, 140);
      ctx.fillStyle = getComputedStyle(canvas).color;
      ctx.font = '700 8.4px "Commit Mono", ui-monospace, monospace';
      ctx.textAlign = "center";
      COVERAGE[name].forEach((row, r) => {
        [...row].forEach((d, c) => {
          const ch = RAMP[Number(d)]!;
          if (ch !== " ") ctx.fillText(ch, c * 7 + 3.5, (r + 1) * 10 - 2);
        });
      });
    };
    draw();
    const mo = new MutationObserver(draw);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    void document.fonts.ready.then(draw);
    return () => mo.disconnect();
  }, [name, size]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{ width: size * (140 / 126), height: size * (140 / 126) }}
    />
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

/** A cell of text at an exact pixel size, so letters and icon share one baseline. */
function Run({ px, children }: { px: 16 | 20; children: ReactNode }) {
  return (
    <Text render={<span style={{ fontSize: px }} className="whitespace-nowrap" />}>{children}</Text>
  );
}

const NAV: { key: string; label: string; icon: AsciiIconName; count?: number }[] = [
  { key: "inbox", label: "Inbox", icon: "inbox", count: 38 },
  { key: "sent", label: "Sent", icon: "mail" },
  { key: "domains", label: "Domains", icon: "globe", count: 4 },
  { key: "search", label: "Search", icon: "search" },
  { key: "settings", label: "Settings", icon: "settings" },
];

export function VariantR2FontSonnet() {
  const [active, setActive] = useState("inbox");
  const [navOpen, setNavOpen] = useState(true);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 bg-background px-4 py-8 md:px-10">
      <header className="flex max-w-3xl flex-col gap-3">
        <Text variant="kicker" level={1}>
          Icon font on the pixel grid
        </Text>
        <Text size="sm">
          <strong>How it is made.</strong> Each icon is drawn once per size as strokes on a pixel grid
          (<code>r2-font-sonnet/build.py</code>, fontTools and shapely, run once with uv): a 16 font
          with one-pixel strokes and a 20 font with two-pixel strokes. Every em is N pixels, so one
          drawing unit is a whole pixel and straight edges land on pixel boundaries at exactly 16 or 20px,
          which is the hinting. The glyphs sit at Private Use Area code points with CommitMono's
          ascent, descent and baseline; the ink is centred on the cap height; each glyph has 2px side bearings so its ink lands on whole pixels, and where a space or a gap is
          already there a −2px margin takes them back (the advance is two CommitMono columns without it). They draw in <code>currentColor</code>,
          and the large form (cells below) is the same 20px drawings sampled onto the 20 × 14 coverage grid.
        </Text>
        <Text size="sm">
          <strong>Adding a 13th icon</strong> costs about ten lines per size in <code>build.py</code>,
          written as pixel coordinates, then one rebuild: the font and the large grid both come out. About
          half an hour with a pixel preview, because each size needs its own coordinates. Then a code point
          in <code>generated.ts</code>.
        </Text>
        <Text size="sm">
          <strong>Where it breaks.</strong> A font only draws at its size: 16px and 20px are crisp, 18px or
          a 1.125 rem icon is soft, and each new size is a new font. Diagonals and circles are antialiased,
          not 1-bit, so they look softer than the pixel SVGs. The glyphs need the font loaded
          (<code>font-display: block</code> hides them until it is), cannot animate per cell, and a screen
          reader reads a private-use character unless it is <code>aria-hidden</code>. The 20px icons are
          visibly heavier than CommitMono's stems.
        </Text>
      </header>

      <Section title="The twelve icons: font, pixel SVG (r2-vector), large">
        <div className="overflow-x-auto border border-border">
          <table className="w-full min-w-[56rem] border-collapse">
            <thead className="bg-muted">
              <tr>
                {[
                  "Icon",
                  "Font 16px",
                  "Vector 16px",
                  "Font 20px",
                  "Vector 20px",
                  "Large, coverage ASCII",
                ].map((label) => (
                  <th key={label} scope="col" className="px-3 py-2 text-left">
                    <Text variant="label" size="xs">
                      {label}
                    </Text>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SPECIMENS.map(([name, label]) => (
                <tr key={name} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left">
                    <Text variant="label" size="sm">
                      {label}
                    </Text>
                  </th>
                  <td className="px-3 py-2">
                    <Run px={16}>
                      Ag <Glyph name={name} size={16} flush /> gH
                    </Run>
                  </td>
                  <td className="px-3 py-2">
                    <Run px={16}>
                      Ag{" "}
                      <span className="inline-block px-0.5 align-[-2px]">
                        <PixelIcon name={name} grid={16} />
                      </span>{" "}
                      gH
                    </Run>
                  </td>
                  <td className="px-3 py-2">
                    <Run px={20}>
                      Ag <Glyph name={name} size={20} flush /> gH
                    </Run>
                  </td>
                  <td className="px-3 py-2">
                    <Run px={20}>
                      Ag{" "}
                      <span className="inline-block px-0.5 align-[-3px]">
                        <PixelIcon name={name} grid={20} />
                      </span>{" "}
                      gH
                    </Run>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      {HAND[name] ? (
                        <AsciiIcon name={HAND[name]} size={56} />
                      ) : (
                        <Coverage name={name} size={56} />
                      )}
                      <Muted>{HAND[name] ? "hand-drawn" : "from the font's drawing"}</Muted>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Muted>
          The "Ag … gH" letters are CommitMono at the same pixel size; the glyph is text between them. Look
          at the glyph's baseline and weight against the letters. The vector columns are the 1-bit grids of
          the round 2 vector variant, set in the same text.
        </Muted>
      </Section>

      <Section title="In running text">
        <div className="flex max-w-3xl flex-col gap-3">
          <Text render={<p style={{ fontSize: 16 }} />}>
            Open <Glyph name="inbox" size={16} flush /> Inbox to read new mail <Glyph name="mail" size={16} flush />,
            search <Glyph name="search" size={16} flush /> by sender, then copy <Glyph name="copy" size={16} flush /> the
            record. Refresh <Glyph name="refresh" size={16} flush /> if it is stale; hide{" "}
            <Glyph name="eye-off" size={16} flush /> the key, and filter <Glyph name="filter" size={16} flush /> by
            domain <Glyph name="globe" size={16} flush />.
          </Text>
          <Text render={<p style={{ fontSize: 20 }} />}>
            Open <Glyph name="inbox" size={20} flush /> Inbox, search <Glyph name="search" size={20} flush />, copy{" "}
            <Glyph name="copy" size={20} flush />, delete <Glyph name="delete" size={20} flush /> and settings{" "}
            <Glyph name="settings" size={20} flush />.
          </Text>
          <Text tone="muted" render={<p style={{ fontSize: 16 }} />}>
            Muted text: <Glyph name="eye" size={16} flush /> the icon follows the colour of its line, as
            currentColor should.
          </Text>
        </div>
      </Section>

      <Section title="In context: real components">
        <div className="grid gap-8 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-6">
            <div className="flex flex-col gap-2">
              <Muted>Outline icon buttons (the sidebar toggle at 20px, the others at 16px)</Muted>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Toggle navigation"
                  aria-expanded={navOpen}
                  onClick={() => setNavOpen(!navOpen)}
                >
                  <Glyph name="sidebar" size={20} box />
                </Button>
                {(["search", "refresh", "filter", "delete"] as const).map((n) => (
                  <Button key={n} variant="outline" size="icon" aria-label={n}>
                    <Glyph name={n} size={16} box />
                  </Button>
                ))}
                <Button variant="outline" size="icon-sm" aria-label="Copy">
                  <Glyph name="copy" size={16} box />
                </Button>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Muted>Buttons with a label</Muted>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline">
                  <Glyph name="inbox" size={16} flush />
                  Inbox
                </Button>
                <Button>
                  <Glyph name="refresh" size={16} flush />
                  Refresh
                </Button>
                <Button variant="outline" size="sm">
                  <Glyph name="filter" size={16} flush />
                  Filter
                </Button>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <Muted>CopyField (the real component, its Remix icons swapped for the font by CSS)</Muted>
              <CopyField className="hk-copy" label="SMTP password" secret value="haku-sample-key-8f2a" />
              <CopyField className="hk-copy" label="Host" value="smtp.haku.example" />
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <Muted>Sidebar nav, large icons (coverage ASCII); one row active</Muted>
            <nav aria-label="Instance" hidden={!navOpen}>
              <SidebarProvider className="min-h-0">
                <Sidebar collapsible="none" className="w-full border border-sidebar-border">
                  <SidebarContent className="p-2">
                    <SidebarGroup>
                      <SidebarGroupLabel>Instance</SidebarGroupLabel>
                      <SidebarMenu>
                        {NAV.map((e) => (
                          <SidebarMenuItem key={e.key}>
                            <SidebarMenuButton
                              type="button"
                              size="lg"
                              isActive={active === e.key}
                              onClick={() => setActive(e.key)}
                            >
                              <AsciiIcon name={e.icon} size={32} active={active === e.key} />
                              <span>{e.label}</span>
                            </SidebarMenuButton>
                            {e.count !== undefined && <SidebarMenuBadge>{e.count}</SidebarMenuBadge>}
                          </SidebarMenuItem>
                        ))}
                      </SidebarMenu>
                    </SidebarGroup>
                  </SidebarContent>
                </Sidebar>
              </SidebarProvider>
            </nav>
          </div>
        </div>
      </Section>
    </div>
  );
}
