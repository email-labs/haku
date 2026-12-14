// PROTOTYPE (#210): CommitMono-sized icon glyphs beside coverage ASCII.
import { useState } from "react";
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import {
  Sidebar,
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@haku/ui/components/sidebar";
import { Text } from "@haku/ui/components/text";
import { AsciiIcon } from "../ascii-icons/ascii-icon";
import type { AsciiIconName } from "../ascii-icons/coverage";
import { coverage, glyphs } from "./r2-font/drawings";
import "./r2-font/specimen.css";

const fontUrl = new URL("./r2-font/icons.woff2", import.meta.url).href;

type IconName = keyof typeof glyphs;
const specimens: readonly (
  | [keyof typeof coverage, string]
  | [IconName, string, AsciiIconName]
)[] = [
  ["copy", "Copy"],
  ["search", "Search", "search"],
  ["refresh", "Refresh"],
  ["globe", "Globe", "globe"],
  ["delete", "Delete", "trash"],
  ["mail", "Mail", "mail"],
  ["inbox", "Inbox", "inbox"],
  ["settings", "Settings", "settings"],
  ["filter", "Filter"],
  ["eye", "Eye"],
  ["eyeOff", "Eye off"],
  ["sidebar", "Sidebar"],
];
const destinations = [
  ["inbox", "Inbox"],
  ["globe", "Domains"],
  ["settings", "Settings"],
] as const;

export function VariantR2Font() {
  const [active, setActive] = useState<AsciiIconName>("inbox");
  const [showNav, setShowNav] = useState(true);

  return (
    <div className="r2-font-specimen mx-auto flex max-w-5xl flex-col gap-6 p-6 pb-16">
      <style>{`@font-face { font-family: "Haku R2 Icons"; src: url("${fontUrl}") format("woff2"); font-display: block; }`}</style>
      <header className="flex flex-col gap-2">
        <Text variant="kicker" level={1}>Icon font</Text>
        <Text size="sm">
          Twelve private-use glyphs share CommitMono’s baseline and advance width.
          Add an icon by drawing its outline, assigning a code point and rebuilding the WOFF2.
          The narrow character cell crowds detailed shapes at 16 px, and the symbols depend on the font loading.
        </Text>
      </header>

      <div className="grid gap-6 md:grid-cols-2">
        <table className="w-full border border-border">
          <thead className="bg-muted">
            <tr>
              {["Icon", "16 px", "20 px", "Coverage ASCII"].map((label) => (
                <th scope="col" key={label} className="px-2 py-2">
                  <Text variant="label" size="xs">{label}</Text>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {specimens.map((specimen) => (
              <tr key={specimen[0]} className="border-t border-border">
                <th scope="row" className="px-2 text-left">
                  <Text variant="label" size="sm">{specimen[1]}</Text>
                </th>
                {([16, 20] as const).map((size) => (
                  <td key={size} className="px-2 text-center">
                    <Text variant="label" tone="muted" render={<span style={{ fontSize: size }} />}>
                      H<span className="r2-font-glyph" aria-hidden="true">{glyphs[specimen[0]]}</span>g
                    </Text>
                  </td>
                ))}
                <td className="px-2 py-1">
                  <div className="flex justify-center">
                    {specimen.length === 3 ? <AsciiIcon name={specimen[2]} size={56} /> : (
                      <pre aria-hidden="true" className="r2-font-coverage">
                        {coverage[specimen[0]]}
                      </pre>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="flex min-w-0 flex-col gap-4">
          <Text variant="kicker" level={2}>In context</Text>
          <Text render={<p style={{ fontSize: 16 }} />}>
            Open Inbox <span aria-hidden="true" className="r2-font-glyph">{glyphs.inbox}</span> to read new mail.
          </Text>
          <Text render={<p style={{ fontSize: 20 }} />}>
            Search <span aria-hidden="true" className="r2-font-glyph">{glyphs.search}</span> by sender or subject.
          </Text>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="icon" aria-label="Toggle instance navigation"
              aria-expanded={showNav} aria-controls="r2-font-navigation" onClick={() => setShowNav(!showNav)}>
              <span className="r2-font-glyph" aria-hidden="true" style={{ fontSize: 20 }}>{glyphs.sidebar}</span>
            </Button>
            <Button variant="outline" onClick={() => setActive("inbox")}>
              <span style={{ fontSize: 16 }}>
                <span className="r2-font-glyph" aria-hidden="true">{glyphs.inbox}</span> Inbox
              </span>
            </Button>
          </div>
          <CopyField className="r2-font-copy" label="SMTP password" secret value="haku-sample-key" />
          <nav id="r2-font-navigation" aria-label="Instance" hidden={!showNav}>
            <SidebarProvider className="min-h-0">
              <Sidebar collapsible="none" className="w-full border border-sidebar-border">
                <SidebarContent className="p-2">
                  <SidebarMenu>
                    {destinations.map(([name, label]) => (
                      <SidebarMenuItem key={name}>
                        <SidebarMenuButton type="button" size="lg" isActive={active === name}
                          onClick={() => setActive(name)}>
                          <AsciiIcon name={name} size={32} active={active === name} />
                          <Text variant="label" size="sm">{label}</Text>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarContent>
              </Sidebar>
            </SidebarProvider>
          </nav>
        </section>
      </div>
    </div>
  );
}
