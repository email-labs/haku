// PROTOTYPE (#273): navigation round two with the pages built by Astra, switched with ?variant=tabs|flat. Throwaway; never merge to main.
import { createFileRoute } from "@tanstack/react-router";
import { NavFlatPrototype } from "../../prototype/astra/nav-flat";
import { NavTabsPrototype } from "../../prototype/astra/nav-tabs";
import { PrototypeSwitcher } from "../../prototype/variant-switcher";

const VARIANTS = [
  { key: "tabs", name: "Domain sidebar + tabs" },
  { key: "flat", name: "Grouped pages" },
] as const;

interface NavSearch {
  variant: "tabs" | "flat";
  org?: string | undefined;
  screen?: string | undefined;
}

export const Route = createFileRoute("/prototype/nav-astra")({
  validateSearch: (search: Record<string, unknown>): NavSearch => ({
    variant: search.variant === "flat" ? "flat" : "tabs",
    org: typeof search.org === "string" ? search.org : undefined,
    screen: typeof search.screen === "string" ? search.screen : undefined,
  }),
  component: NavPrototype,
});

function NavPrototype() {
  const { variant } = Route.useSearch();
  return (
    <>
      {variant === "flat" ? <NavFlatPrototype /> : <NavTabsPrototype />}
      <PrototypeSwitcher variants={VARIANTS} current={variant} />
    </>
  );
}
