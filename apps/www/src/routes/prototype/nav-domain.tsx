// PROTOTYPE (#273): navigation round three, one list of pages under a domain selector, switched with ?variant=astra|opus|gemini. Throwaway; never merge to main.
import { createFileRoute } from "@tanstack/react-router";
import { AstraDomainNav } from "../../prototype/domain-nav/astra/nav";
import { GeminiDomainNav } from "../../prototype/domain-nav/gemini/nav";
import { OpusDomainNav } from "../../prototype/domain-nav/opus/nav";
import { PrototypeSwitcher } from "../../prototype/variant-switcher";

const VARIANTS = [
  { key: "astra", name: "Astra 6.3" },
  { key: "opus", name: "Opus 5.5" },
  { key: "gemini", name: "Gemini 4 Neon" },
] as const;

const SHELLS = { astra: AstraDomainNav, opus: OpusDomainNav, gemini: GeminiDomainNav } as const;

interface NavSearch {
  variant: keyof typeof SHELLS;
  org?: string | undefined;
  /** Chosen Primary Domain; absent means all of them. */
  domain?: string | undefined;
  screen?: string | undefined;
}

const text = (value: unknown) => (typeof value === "string" ? value : undefined);

export const Route = createFileRoute("/prototype/nav-domain")({
  validateSearch: (search: Record<string, unknown>): NavSearch => ({
    variant: search.variant === "opus" || search.variant === "gemini" ? search.variant : "astra",
    org: text(search.org),
    domain: text(search.domain),
    screen: text(search.screen),
  }),
  component: NavPrototype,
});

function NavPrototype() {
  const { variant } = Route.useSearch();
  const Shell = SHELLS[variant];
  return (
    <>
      <Shell />
      <PrototypeSwitcher variants={VARIANTS} current={variant} />
    </>
  );
}
