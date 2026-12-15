import { Moon } from "pixelarticons/react/Moon.js";
import { Sun } from "pixelarticons/react/Sun.js";
import { Link } from "@tanstack/react-router";
import { Button } from "@haku/ui/components/button";
import { Logo } from "@haku/ui/components/logo";
import { Text } from "@haku/ui/components/text";

import { LogoMenu } from "./logo-menu";
import { useTheme } from "./theme";
import { useInDesign } from "./use-in-design";

/**
 * The site header on every page: the lockup, linking home, and the theme toggle. In the design
 * section the lockup reads DESIGN instead of the wordmark.
 */
export function SiteHeader() {
  const inDesign = useInDesign();
  return (
    <header className="sticky top-0 z-40 flex dither-bar h-14 items-center justify-between gap-4 border-b border-border bg-background/85 backdrop-blur-xs px-4">
      <LogoMenu>
        <Text render={<Link to="/" />} tone="foreground" className="inline-flex items-center gap-2">
          <Logo className="size-6" />
          {/* oxlint-disable-next-line better-tailwindcss/no-restricted-classes -- the lockup is the one bold text, in capitals like `HAKU.` (docs/design.md#words) */}
          <Text render={<span />} size="lg" tone="foreground" className="font-bold">
            {inDesign ? "DESIGN" : "HAKU."}
          </Text>
        </Text>
      </LogoMenu>
      <ThemeToggle />
    </header>
  );
}

/** Shows the icon of the theme it switches to, and says so in its name. */
function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <Button
      variant="outline"
      size="icon-sm"
      aria-label={`Switch to ${next} theme`}
      onClick={toggle}
    >
      <Icon aria-hidden />
    </Button>
  );
}
