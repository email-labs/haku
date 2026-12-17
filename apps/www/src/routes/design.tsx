import { Outlet, createFileRoute } from "@tanstack/react-router";

import { designNav } from "../design/nav";
import { DesignSidebar } from "../design/sidebar";

export const Route = createFileRoute("/design")({
  head: ({ matches }) => {
    const path = matches.at(-1)?.pathname.replace(/\/$/, "");
    const titles = new Map(
      designNav.flatMap(({ items }) => items.map(({ to, title }) => [to, title])),
    );
    titles.set("/design", "Design Guidelines");
    titles.set("/design/components", "Components");
    const name = titles.get(path ?? "/design") ?? "Design Guidelines";
    return { meta: [{ title: `Haku :: ${name}` }] };
  },
  component: DesignLayout,
});

function DesignLayout() {
  return (
    <div className="flex flex-col md:flex-row">
      <DesignSidebar />
      <main className="min-w-0 flex-1 px-4 py-8 md:px-8">
        <div className="mx-auto max-w-4xl page-flow">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
