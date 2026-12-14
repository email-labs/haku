// PROTOTYPE (#210) round 2, "icon font in CommitMono's style" (Gemini 4 Neon):
// A 1.5 KB CFF OpenType WOFF2 built from CommitMono's own metrics (UPM 1600, 2ch double-width cell,
// 0.0625em symbol stroke weight, cap-height centered) with two optical masters on the same PUA
// codepoints (16px default on a 15x15 odd pixel grid; 20px via OpenType ss01 on a 19x19 grid).
// Large form stays coverage ASCII.
import { useState, type ReactNode } from "react";
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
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
import { CODEPOINTS, ICON_NAMES, type IconName } from "./r2-font-neon/glyphs";
import { ASCII_EXISTING, FontIcon, LargeCoverageIcon } from "./r2-font-neon/icons";
import "./r2-font-neon/specimen.css";

const LABELS: Record<IconName, string> = {
  copy: "Copy",
  search: "Search",
  refresh: "Refresh",
  globe: "Globe",
  delete: "Delete",
  mail: "Mail",
  inbox: "Inbox",
  settings: "Settings",
  filter: "Filter",
  eye: "Eye",
  "eye-off": "Eye off",
  sidebar: "Sidebar",
};

const NAV_ITEMS: readonly { key: string; label: string; icon: IconName; count?: number }[] = [
  { key: "inbox", label: "Inbox", icon: "inbox", count: 38 },
  { key: "sent", label: "Sent", icon: "mail" },
  { key: "domains", label: "Domains", icon: "globe", count: 4 },
  { key: "search", label: "Search", icon: "search" },
  { key: "filters", label: "Filters", icon: "filter", count: 2 },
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
    <Text render={<span className="inline-flex items-center" />} tone={tone}>
      {children}
    </Text>
  );
}

export function VariantR2FontNeon() {
  const [activeNav, setActiveNav] = useState("inbox");
  const [navOpen, setNavOpen] = useState(true);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 bg-background px-4 py-8 pb-16 md:px-10">
      <PageHeader>
        <PageHeaderRow>
          <div>
            <PageHeaderTitle>Icon font in CommitMono style</PageHeaderTitle>
            <PageHeaderDescription>
              Variant r2-font-neon for #210: a 2.6 KB CFF WOFF2 icon font sharing CommitMono&apos;s
              vertical metrics, baseline, and symbol stroke weight in a double-width 2ch cell, with
              separate 16px and 20px optical masters via OpenType ss01. Large icons stay coverage
              ASCII.
            </PageHeaderDescription>
          </div>
        </PageHeaderRow>
      </PageHeader>

      <Section title="How these are made">
        <div className="grid max-w-6xl gap-6 md:grid-cols-3">
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              The method
            </Text>
            <Text size="sm">
              <code>build.py</code> reads CommitMono&apos;s real font metrics (ascent 0.9em, descent
              -0.2em, cap height 0.7em, cap-centre 0.35em) into a UPM-1600 CFF WOFF2 so 1 CSS px at
              16px is exactly 100 units and at 20px is 80 units. Each glyph gets a double-width 2ch
              advance (1920 units) instead of a cramped 1ch cell, giving a 13–15px live canvas at
              16px. Outlines are true cubic Beziers unioned with Skia PathOps at 0.0625em stroke
              weight (matching CommitMono&apos;s box-drawing and square symbols). Twelve PUA
              codepoints (U+E000–U+E00B) carry the 16px odd-grid master by default and switch to a
              19x19 20px master (8-tooth gear, sidebar rail ticks, tapered bin) via OpenType{" "}
              <code>ss01</code>.
            </Text>
          </div>
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              Cost of a 13th icon
            </Text>
            <Text size="sm">
              Add its 16px and 20px geometry functions to <code>build.py</code> (about 8–15 lines of
              Skia primitives per master), append the name to <code>ICON_ORDER</code>, and run{" "}
              <code>build.py</code> via <code>uv</code>. In under a second it rebuilds{" "}
              <code>haku-icons-neon.woff2</code>, updates <code>glyphs.ts</code> with the next PUA
              codepoint, and samples an analytical 20x14 coverage-ASCII grid if the icon is not
              already hand-tuned in <code>ascii-icons</code>. Budget 10–15 minutes per new icon,
              mostly spent verifying 16px counter spacing in both themes.
            </Text>
          </div>
          <div className="flex flex-col gap-2">
            <Text variant="heading" level={3} size="sm">
              Where it breaks
            </Text>
            <Text size="sm">
              Icons depend on the WOFF2 loading: a blocked or slow font shows missing-glyph boxes,
              so production needs preloading or an inline data URI. Glyphs are strictly single-tone
              and static—no duotone fills, animated inner parts, or per-stroke hover motion (that
              stays with coverage ASCII). Non-standard CSS sizes (13px, 18px) fall between the 16px
              and 20px pixel locks, and <code>2ch</code> is wider than a single character inside
              tight 1-column slots. PUA codepoints carry no meaning to screen readers, so every glyph
              must stay <code>aria-hidden</code> inside a labelled control.
            </Text>
          </div>
        </div>
      </Section>

      <Section title="The twelve icons: 16px, 20px (ss01), metric match and coverage ASCII">
        <div className="overflow-x-auto border border-border">
          <table className="w-full border-collapse">
            <thead className="border-b border-border bg-muted">
              <tr>
                {[
                  "Icon",
                  "PUA",
                  "16px solo",
                  "16px inline",
                  "20px ss01",
                  "20px inline",
                  "48px loupe (16 / 20)",
                  "Coverage ASCII",
                ].map((label) => (
                  <th key={label} scope="col" className="px-3 py-2 text-left">
                    <Text variant="label" size="xs" tone="muted">
                      {label}
                    </Text>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ICON_NAMES.map((name) => (
                <tr key={name} className="border-b border-border last:border-b-0">
                  <th scope="row" className="px-3 py-3 text-left font-normal">
                    <Text variant="label" size="sm">
                      {LABELS[name]}
                    </Text>
                  </th>
                  <td className="px-3 py-3">
                    <Text variant="code" size="xs" tone="muted">
                      {CODEPOINTS[name]}
                    </Text>
                  </td>
                  <td className="px-3 py-3">
                    <Ink>
                      <FontIcon name={name} size={16} />
                    </Ink>
                  </td>
                  <td className="px-3 py-3">
                    <Text render={<span style={{ fontSize: "16px", lineHeight: 1 }} />}>
                      H
                      <FontIcon name={name} size={16} />g
                    </Text>
                  </td>
                  <td className="px-3 py-3">
                    <Ink>
                      <FontIcon name={name} size={20} />
                    </Ink>
                  </td>
                  <td className="px-3 py-3">
                    <Text render={<span style={{ fontSize: "20px", lineHeight: 1 }} />}>
                      H
                      <FontIcon name={name} size={20} />g
                    </Text>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-3">
                      <Ink tone="muted">
                        <FontIcon name={name} size={40} optical={16} />
                      </Ink>
                      <Ink>
                        <FontIcon name={name} size={40} optical={20} />
                      </Ink>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      <Ink>
                        <LargeCoverageIcon name={name} size={56} />
                      </Ink>
                      <Text size="xs" tone="muted">
                        {ASCII_EXISTING[name] ? "AsciiIcon" : "generated"}
                      </Text>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Text size="xs" tone="muted">
          The 48px loupe column shows the 16px master (muted, left) beside the 20px ss01 master
          (foreground, right) so optical changes like the 6-tooth vs 8-tooth gear, tapered bin, and
          sidebar nav ticks can be inspected.
        </Text>
      </Section>

      <Section title="One family and monospace column alignment">
        <div className="flex flex-col gap-6 border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-6">
            <Text size="xs" tone="muted" className="w-24">
              16px default
            </Text>
            <div className="flex flex-wrap items-center gap-4">
              {ICON_NAMES.map((n) => (
                <Ink key={n}>
                  <FontIcon name={n} size={16} />
                </Ink>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <Text size="xs" tone="muted" className="w-24">
              20px ss01
            </Text>
            <div className="flex flex-wrap items-center gap-4">
              {ICON_NAMES.map((n) => (
                <Ink key={n}>
                  <FontIcon name={n} size={20} />
                </Ink>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <Text size="xs" tone="muted" className="w-24">
              16px muted
            </Text>
            <div className="flex flex-wrap items-center gap-4">
              {ICON_NAMES.map((n) => (
                <Ink key={n} tone="muted">
                  <FontIcon name={n} size={16} />
                </Ink>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <Text size="xs" tone="muted" className="w-24">
              Large 56px
            </Text>
            <div className="flex flex-wrap items-center gap-4">
              {ICON_NAMES.map((n) => (
                <Ink key={n}>
                  <LargeCoverageIcon name={n} size={56} />
                </Ink>
              ))}
            </div>
          </div>

          <div className="border-t border-border pt-4">
            <Text size="xs" tone="muted" className="mb-2 block">
              2ch column proof: each icon occupies exactly two CommitMono cells
            </Text>
            <div className="overflow-x-auto">
              <Text
                render={<pre style={{ fontSize: "16px", lineHeight: "24px" }} />}
                tone="muted"
              >
                {"|01|02|03|04|05|06|07|08|09|10|11|12|"}
              </Text>
              <Text render={<pre style={{ fontSize: "16px", lineHeight: "24px" }} />}>
                {"|"}
                {ICON_NAMES.map((n) => (
                  <span key={n}>
                    <FontIcon name={n} size={16} />
                    {"|"}
                  </span>
                ))}
              </Text>
              <Text
                render={<pre style={{ fontSize: "16px", lineHeight: "24px" }} />}
                tone="muted"
              >
                {"|cp|sr|rf|gl|dl|ml|in|st|fl|ey|eo|sb|"}
              </Text>
            </div>
          </div>
        </div>
      </Section>

      <Section title="Inline in CommitMono running text">
        <div className="flex flex-col gap-4 border border-border bg-card p-6">
          <Text render={<p style={{ fontSize: "16px", lineHeight: "28px" }} />}>
            16px prose: Open <FontIcon name="inbox" size={16} /> Inbox or{" "}
            <FontIcon name="mail" size={16} /> Sent, filter <FontIcon name="filter" size={16} /> by
            header, search <FontIcon name="search" size={16} /> full text, inspect{" "}
            <FontIcon name="globe" size={16} /> Domains, or adjust{" "}
            <FontIcon name="settings" size={16} /> Settings.
          </Text>
          <Text render={<p style={{ fontSize: "20px", lineHeight: "34px" }} />}>
            20px prose: Copy <FontIcon name="copy" size={20} /> key, reveal{" "}
            <FontIcon name="eye" size={20} /> or hide <FontIcon name="eye-off" size={20} /> secret,
            refresh <FontIcon name="refresh" size={20} /> DNS, or delete{" "}
            <FontIcon name="delete" size={20} /> records.
          </Text>
          <Text
            render={<p style={{ fontSize: "16px", lineHeight: "28px" }} />}
            tone="muted"
          >
            Baseline check against CommitMono symbols: □ ○ + × ✓ ›{" "}
            <FontIcon name="sidebar" size={16} /> <FontIcon name="copy" size={16} />{" "}
            <FontIcon name="globe" size={16} /> <FontIcon name="settings" size={16} />{" "}
            <FontIcon name="eye" size={16} /> Hxpg
          </Text>
        </div>
      </Section>

      <Section title="In context: outline icon buttons and CopyField">
        <div className="grid gap-8 md:grid-cols-2">
          <div className="flex flex-col gap-4">
            <Text size="xs" tone="muted">
              Outline icon buttons (16px default and 20px ss01)
            </Text>
            <div className="flex flex-wrap items-center gap-3">
              {(["copy", "search", "refresh", "filter", "eye", "settings"] as const).map((n) => (
                <Button key={n} variant="outline" size="icon" aria-label={LABELS[n]}>
                  <FontIcon name={n} size={16} />
                </Button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {(["copy", "search", "refresh", "globe", "eye-off", "sidebar"] as const).map((n) => (
                <Button key={`${n}-20`} variant="outline" size="icon-lg" aria-label={LABELS[n]}>
                  <FontIcon name={n} size={20} />
                </Button>
              ))}
            </div>
            <Text size="xs" tone="muted">
              Outline buttons with text labels (icons sit on the text baseline)
            </Text>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm">
                <span style={{ fontSize: "16px", lineHeight: 1 }}>
                  <FontIcon name="refresh" size={16} /> Refresh
                </span>
              </Button>
              <Button variant="outline" size="sm">
                <span style={{ fontSize: "16px", lineHeight: 1 }}>
                  <FontIcon name="filter" size={16} /> Filter
                </span>
              </Button>
              <Button variant="outline">
                <span style={{ fontSize: "16px", lineHeight: 1 }}>
                  <FontIcon name="mail" size={16} /> Compose
                </span>
              </Button>
              <Button variant="destructive" size="sm">
                <span style={{ fontSize: "16px", lineHeight: 1 }}>
                  <FontIcon name="delete" size={16} /> Delete
                </span>
              </Button>
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <Text size="xs" tone="muted">
              Real CopyField with WOFF2 font glyphs (click eye and copy)
            </Text>
            <CopyField className="r2fn-copy" label="SMTP host" value="smtp.haku.example" />
            <CopyField
              className="r2fn-copy"
              label="SMTP password"
              secret
              value="hk_live_9f2c41d0a7b3e8"
            />
          </div>
        </div>
      </Section>

      <Section title="In context: Sidebar navigation">
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="icon"
              aria-label="Toggle sidebar preview"
              aria-expanded={navOpen}
              aria-controls="r2fn-sidebar-demo"
              onClick={() => setNavOpen((v) => !v)}
            >
              <FontIcon name="sidebar" size={16} />
            </Button>
            <Text size="xs" tone="muted">
              Click any row to change the active destination; large icons use coverage ASCII.
            </Text>
          </div>
          <div
            id="r2fn-sidebar-demo"
            className="relative h-112 transform-gpu overflow-hidden border border-border"
          >
            <Text render={<SidebarProvider className="h-full min-h-0" />} size="sm">
              {navOpen && (
                <Sidebar collapsible="none" className="h-full border-r border-sidebar-border">
                  <SidebarHeader className="p-4">
                    <Text variant="label" size="sm" className="px-2 font-bold">
                      haku.
                    </Text>
                  </SidebarHeader>
                  <SidebarContent className="px-2">
                    <SidebarGroup>
                      <SidebarGroupLabel>Instance</SidebarGroupLabel>
                      <SidebarMenu>
                        {NAV_ITEMS.map((item) => (
                          <SidebarMenuItem key={item.key}>
                            <SidebarMenuButton
                              type="button"
                              size="lg"
                              isActive={activeNav === item.key}
                              onClick={() => setActiveNav(item.key)}
                            >
                              <LargeCoverageIcon
                                name={item.icon}
                                size={40}
                                active={activeNav === item.key}
                              />
                              <span>{item.label}</span>
                            </SidebarMenuButton>
                            {item.count !== undefined && (
                              <SidebarMenuBadge>{item.count}</SidebarMenuBadge>
                            )}
                          </SidebarMenuItem>
                        ))}
                      </SidebarMenu>
                    </SidebarGroup>
                  </SidebarContent>
                </Sidebar>
              )}
              <SidebarInset className="min-w-0 p-6">
                <div className="flex flex-col gap-3">
                  <Text variant="heading" level={3} size="md">
                    <FontIcon
                      name={NAV_ITEMS.find((i) => i.key === activeNav)?.icon ?? "inbox"}
                      size={20}
                    />{" "}
                    {NAV_ITEMS.find((i) => i.key === activeNav)?.label ?? "Inbox"}
                  </Text>
                  <Text size="sm" tone="muted">
                    Sidebar navigation uses large animated coverage ASCII; inline headings, buttons,
                    and copy fields use the CommitMono-aligned icon font.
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
