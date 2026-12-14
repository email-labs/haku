// PROTOTYPE (#210): one 16×16 pixel drawing per icon, shared across sizes.
import { useState } from "react";
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@haku/ui/components/sidebar";
import { Text } from "@haku/ui/components/text";

// Integer corners keep each drawing on the pixel grid. Inner contours cut out the negative space.
const drawings = {
  copy: "M2 1H11V3H4V10H2Z M5 4H14V15H5Z M6 5V14H13V5Z",
  search:
    "M4 1H9V2H11V4H12V9H11V10H12V11H13V12H14V13H15V15H13V14H12V13H11V12H10V11H9V12H4V11H2V9H1V4H2V2H4Z M4 3V4H3V9H4V10H9V9H10V4H9V3Z",
  refresh:
    "M5 2H11V3H13V4H14V1H15V7H9V5H12V4H10V3H6V4H4V6H3V7H1V5H2V4H3V3H5Z M1 9H7V11H4V12H6V13H10V12H12V10H13V9H15V11H14V12H13V13H11V14H5V13H3V12H2V15H1Z",
  globe:
    "M5 1H11V2H13V3H14V5H15V11H14V13H13V14H11V15H5V14H3V13H2V11H1V5H2V3H3V2H5Z M6 2H5V3H4V4H3V6H2V7H5V4H6Z M8 2H7V5H6V7H10V5H9V2Z M10 2V4H11V7H14V6H13V4H12V3H11V2Z M2 9V10H3V12H4V13H5V14H6V12H5V9Z M6 9V11H7V14H9V11H10V9Z M11 9V12H10V14H11V13H12V12H13V10H14V9Z",
  delete: "M6 1H10V3H14V5H2V3H6Z M3 6H5V13H11V6H13V14H12V15H4V14H3Z M7 6H9V12H7Z",
  mail: "M1 3H15V13H1Z M3 4V5H4V6H5V7H6V8H7V9H9V8H10V7H11V6H12V5H13V4Z M2 6V12H14V6H13V7H12V8H11V9H10V10H6V9H5V8H4V7H3V6Z",
  inbox:
    "M4 2H12V4H13V6H14V8H15V14H1V8H2V6H3V4H4Z M5 3V5H4V7H3V8H6V9H7V10H9V9H10V8H13V7H12V5H11V3Z M2 9V13H14V9H11V10H10V11H6V10H5V9Z",
  settings:
    "M6 1H10V3H11V4H13V3H14V5H15V7H13V9H15V11H14V13H13V12H11V13H10V15H6V13H5V12H3V13H2V11H1V9H3V7H1V5H2V3H3V4H5V3H6Z M7 5V6H6V7H5V9H6V10H7V11H9V10H10V9H11V7H10V6H9V5Z",
  filter:
    "M1 2H15V4H14V5H13V6H12V7H11V8H10V13H9V14H8V15H6V8H5V7H4V6H3V5H2V4H1Z M4 4V5H5V6H6V7H7V12H8V11H9V7H10V6H11V5H12V4Z",
  eye: "M5 4H11V5H13V6H14V7H15V9H14V10H13V11H11V12H5V11H3V10H2V9H1V7H2V6H3V5H5Z M5 6V7H3V9H5V10H7V9H6V7H7V6Z M9 6V7H10V9H9V10H11V9H13V7H11V6Z",
  eyeOff:
    "M12 2H14V4H13V5H12V6H11V7H10V8H9V9H8V10H7V11H6V12H5V13H4V14H2V12H3V11H4V10H5V9H6V8H7V7H8V6H9V5H10V4H11V3H12Z M5 4H9V5H8V6H5V7H3V9H4V10H2V9H1V7H2V6H3V5H5Z M13 6H14V7H15V9H14V10H13V11H11V12H7V11H8V10H11V9H13V7H12V6Z",
  sidebar: "M1 2H15V14H1Z M2 3V13H6V3Z M7 3V13H14V3Z M3 5H5V6H3Z M3 7H5V8H3Z M3 9H5V10H3Z",
};

const specimens = [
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
  ["eyeOff", "Eye off"],
  ["sidebar", "Sidebar"],
] as const;

const destinations = [
  ["globe", "Domains"],
  ["inbox", "Inbox"],
  ["mail", "Sent"],
  ["settings", "Settings"],
] as const;

function PixelIcon({ name, size }: { name: keyof typeof drawings; size: 16 | 20 | 32 }) {
  // The wrapper preserves the requested size inside controls with their own SVG sizing rules.
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 align-middle"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 16 16" style={{ width: size, height: size }} shapeRendering="crispEdges">
        <path d={drawings[name]} fill="currentColor" fillRule="evenodd" />
      </svg>
    </span>
  );
}

// CopyField owns the button behavior and has no icon slots. Swap the artwork via a mask
// within this sample, using the button state to keep the reveal and copied feedback intact.
function mask(path: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges"><path fill-rule="evenodd" d="${path}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

export function VariantSol() {
  const [active, setActive] = useState<(typeof destinations)[number][0]>("inbox");
  const [showSidebar, setShowSidebar] = useState(true);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 pt-8 pb-16 md:px-8">
      <style>{`
        .sol-copy-field [data-slot="input-group-addon"] button svg > * { visibility: hidden; }
        .sol-copy-field [data-slot="input-group-addon"] button svg {
          width: 16px;
          height: 16px;
          background-color: currentColor;
          mask: ${mask(drawings.copy)} center / contain no-repeat;
        }
        .sol-copy-field button[aria-pressed="false"] svg { mask-image: ${mask(drawings.eye)}; }
        .sol-copy-field button[aria-pressed="true"] svg { mask-image: ${mask(drawings.eyeOff)}; }
        .sol-copy-field button[aria-label="Copied"] svg {
          mask-image: ${mask("M2 7H4V8H5V9H6V10H7V9H8V8H9V7H10V6H11V5H12V4H14V6H13V7H12V8H11V9H10V10H9V11H8V12H5V11H4V10H3V9H2Z")};
        }
      `}</style>

      <header className="flex flex-col gap-2">
        <Text variant="kicker" level={1} size="lg">
          1-bit icons
        </Text>
        <Text tone="muted" size="sm" className="max-w-3xl">
          Each mark is drawn on a 16×16 grid. Stepped corners borrow from Haku’s dithered graphics,
          and open interiors keep the marks legible in small controls.
        </Text>
      </header>

      <div className="grid items-start gap-8 md:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-3">
          <Text variant="kicker" level={2}>
            Size comparison
          </Text>
          <table className="w-full table-fixed border border-border">
            <thead>
              <tr className="border-b border-border bg-muted">
                <th scope="col" className="w-2/5 px-3 py-2 text-left">
                  <Text variant="label" size="xs" tone="muted">
                    Icon
                  </Text>
                </th>
                {[16, 20, 32].map((size) => (
                  <th key={size} scope="col" className="py-2">
                    <Text variant="label" size="xs" tone="muted">
                      {size} px
                    </Text>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {specimens.map(([name, label]) => (
                <tr key={name} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left">
                    <Text variant="label" size="sm">
                      {label}
                    </Text>
                  </th>
                  {([16, 20, 32] as const).map((size) => (
                    <td key={size} className="text-center align-middle">
                      <PixelIcon name={name} size={size} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="flex min-w-0 flex-col gap-3">
          <Text variant="kicker" level={2}>
            In use
          </Text>
          <div className="flex flex-col gap-3 border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <Text variant="label" size="sm">
                Instance navigation
              </Text>
              <Button
                variant="outline"
                size="icon"
                aria-label="Show instance navigation"
                aria-pressed={showSidebar}
                aria-controls="sol-instance-navigation"
                onClick={() => setShowSidebar(!showSidebar)}
              >
                <PixelIcon name="sidebar" size={20} />
              </Button>
            </div>
            <nav id="sol-instance-navigation" aria-label="Instance" hidden={!showSidebar}>
              <SidebarProvider className="min-h-0">
                <Sidebar collapsible="none" className="w-full border border-sidebar-border">
                  <SidebarContent>
                    <SidebarGroup>
                      <SidebarGroupLabel>Instance</SidebarGroupLabel>
                      <SidebarMenu>
                        {destinations.map(([name, label]) => (
                          <SidebarMenuItem key={name}>
                            <SidebarMenuButton
                              type="button"
                              size="lg"
                              className="motion-reduce:transition-none"
                              isActive={active === name}
                              onClick={() => setActive(name)}
                            >
                              <PixelIcon name={name} size={32} />
                              <Text variant="label" size="xs">
                                {label}
                              </Text>
                            </SidebarMenuButton>
                          </SidebarMenuItem>
                        ))}
                      </SidebarMenu>
                    </SidebarGroup>
                  </SidebarContent>
                </Sidebar>
              </SidebarProvider>
            </nav>
            <CopyField
              className="sol-copy-field"
              label="SMTP password"
              secret
              value="haku-sample-key"
            />
          </div>

          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <Text size="sm" tone="muted">
              Use one drawing at all sizes. Keep larger ASCII artwork for empty states.
            </Text>
            <Text size="sm" tone="muted">
              Set ›, ×, + and … in CommitMono for navigation, close, add and more.
            </Text>
            <Text size="sm" tone="muted">
              Keep icons still on hover and selection. Reveal and copy feedback swap instantly in
              either motion setting.
            </Text>
          </div>
        </section>
      </div>
    </div>
  );
}
