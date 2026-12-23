/** The large ASCII icon of a console page, on a canvas. */
import { cn } from "cn";
import { useEffect, useRef } from "react";
import { Text } from "@haku/ui/components/text";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";

import { animate, beginFrame } from "./canvas";
import {
  type AsciiIconName,
  type IconMoment,
  assembleSeconds,
  iconCells,
  iconGrid,
} from "./icon-cells";

/** How far outside the icon the pointer starts to light it, in CSS pixels. */
const reach = 24;

/** Draws the icon as it is at one moment. */
function draw(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  name: AsciiIconName,
  moment: IconMoment,
) {
  const cell = {
    width: canvas.clientWidth / iconGrid.columns,
    height: canvas.clientHeight / iconGrid.rows,
  };
  beginFrame(canvas, context, cell.width * 1.2);
  context.font = `700 ${context.font}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  for (const { column, row, char, alpha } of iconCells(name, moment)) {
    context.globalAlpha = alpha;
    context.fillText(char, (column + 0.5) * cell.width, (row + 0.5) * cell.height);
  }
}

/**
 * The large icon in a console page's header. It assembles when the page opens and moves once, and
 * again when the header is hovered. At rest a faint band of light crosses it, and it lights up near
 * the pointer. It is decoration, so assistive technology skips it. Under reduced motion it is a
 * still drawing. `className` sets its width.
 */
export function AsciiIcon({
  name,
  className,
}: {
  readonly name: AsciiIconName;
  readonly className: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let now = 0;
    let movedAt = assembleSeconds;
    let pointer: IconMoment["pointer"];
    const stop = animate(canvas, reducedMotion, (seconds) => {
      now = seconds;
      draw(canvas, context, name, {
        seconds: reducedMotion ? undefined : seconds,
        movedAt,
        pointer,
      });
    });
    if (reducedMotion) return stop;

    const move = () => {
      movedAt = Math.max(now, assembleSeconds);
    };
    const point = ({ clientX, clientY }: PointerEvent) => {
      const { left, right, top, bottom, width, height } = canvas.getBoundingClientRect();
      const near =
        clientX > left - reach &&
        clientX < right + reach &&
        clientY > top - reach &&
        clientY < bottom + reach;
      pointer = near
        ? {
            column: ((clientX - left) / width) * iconGrid.columns - 0.5,
            row: ((clientY - top) / height) * iconGrid.rows - 0.5,
          }
        : undefined;
    };
    const header = canvas.closest("header");
    header?.addEventListener("pointerenter", move);
    window.addEventListener("pointermove", point, { passive: true });
    return () => {
      stop();
      header?.removeEventListener("pointerenter", move);
      window.removeEventListener("pointermove", point);
    };
  }, [name, reducedMotion]);

  return (
    <Text
      render={<div />}
      aria-hidden="true"
      tone="foreground"
      className={cn("shrink-0", className)}
    >
      <canvas ref={ref} className="icon-glow block aspect-21/20 w-full" />
    </Text>
  );
}
