import { Glyph } from "@haku/ui/components/glyph";
import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@haku/ui/components/context-menu";
import { useCopy } from "@haku/ui/hooks/use-copy";

import { logoSvg } from "./logo-svg";
import { useInDesign } from "./use-in-design";

/**
 * The foreground of the theme on screen, as the browser resolves it. `body` is `text-foreground`,
 * so its computed colour is the token's value, not the token's name.
 */
function currentForeground() {
  return getComputedStyle(document.body).color;
}

/**
 * Wraps the header lockup in the logo's context menu. "Copy logo as SVG" puts the mark on the
 * clipboard in the current foreground colour. The second item goes to the design guidelines, or
 * home when the reader is already in them.
 */
export function LogoMenu({ children }: { children: ReactNode }) {
  const { copy } = useCopy();
  const inDesign = useInDesign();

  return (
    <ContextMenu>
      <ContextMenuTrigger className="inline-flex">{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onClick={() => void copy(logoSvg(currentForeground()))}>
          <Glyph name="copy" />
          Copy logo as SVG
        </ContextMenuItem>
        {inDesign ? (
          <ContextMenuItem render={<Link to="/" />}>
            <Glyph name="home" />
            Home
          </ContextMenuItem>
        ) : (
          <ContextMenuItem render={<Link to="/design" />}>
            <Glyph name="book-open" />
            Design guidelines
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
