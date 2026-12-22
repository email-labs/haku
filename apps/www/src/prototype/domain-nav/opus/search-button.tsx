// PROTOTYPE (#273): the sidebar's way into the command palette. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { Glyph } from "@haku/ui/components/glyph";
import { Kbd } from "@haku/ui/components/kbd";
import { useSidebar } from "@haku/ui/components/sidebar";
import { useSyncExternalStore } from "react";

const never = () => () => {};

/** The palette's shortcut as this platform writes it. Empty until the browser is known. */
function useShortcut() {
  return useSyncExternalStore(
    never,
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K"),
    () => "",
  );
}

/** A search field to look at, a button to use: it opens the palette, which has the real field. */
export function SearchButton({ onClick }: { onClick: () => void }) {
  const shortcut = useShortcut();
  const { isMobile } = useSidebar();
  return (
    <Button
      variant="ghost"
      aria-label="Search"
      aria-keyshortcuts="Meta+K Control+K"
      aria-haspopup="dialog"
      onClick={onClick}
      className="h-7 w-36 justify-start gap-2 border-input px-2 hover:border-foreground/40"
    >
      <Glyph name="search" />
      Search
      {!isMobile && <Kbd className="ml-auto border-0 px-0">{shortcut}</Kbd>}
    </Button>
  );
}
