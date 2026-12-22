/** Shared controls for throwaway prototype variants. */
import { Button } from "@haku/ui/components/button";
import { Glyph } from "@haku/ui/components/glyph";
import { Text } from "@haku/ui/components/text";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useCallback } from "react";

/** Shareable key and display name for one prototype. */
export interface PrototypeVariant {
  readonly key: string;
  readonly name: string;
}

/** Cycle with buttons or arrow keys without adding history entries. */
export function PrototypeSwitcher({
  variants,
  current,
}: {
  variants: readonly PrototypeVariant[];
  current: string;
}) {
  const navigate = useNavigate();
  const enabled = useRouterState({
    select: ({ location }) => import.meta.env.DEV || location.pathname.startsWith("/prototype/"),
  });
  const index = Math.max(
    0,
    variants.findIndex((variant) => variant.key === current),
  );
  const changeVariant = useCallback(
    (step: number) => {
      const next = variants[(index + step + variants.length) % variants.length];
      // The router owns navigation and reports failures through its error boundary.
      if (next)
        void navigate({
          to: ".",
          search: (prev: object) => ({ ...prev, variant: next.key }),
          replace: true,
        });
    },
    [index, navigate, variants],
  );

  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        target?.closest("input, textarea, select, [contenteditable], [role=dialog]")
      )
        return;
      if (event.key === "ArrowLeft") changeVariant(-1);
      if (event.key === "ArrowRight") changeVariant(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changeVariant, enabled]);

  // Existing isolated /prototype pages also run in bundled review builds.

  if (!enabled) return null;
  const active = variants[index];
  return (
    <div className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 border border-border bg-popover px-3 py-2">
      <Button
        variant="outline"
        size="icon-sm"
        onClick={() => changeVariant(-1)}
        aria-label="Previous variant"
      >
        <Glyph name="caret-left" />
      </Button>
      <Text size="xs" className="whitespace-nowrap">
        {active?.key} ({active?.name})
      </Text>
      <Button
        variant="outline"
        size="icon-sm"
        onClick={() => changeVariant(1)}
        aria-label="Next variant"
      >
        <Glyph name="caret-right" />
      </Button>
    </div>
  );
}
