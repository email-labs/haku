import { useEffect, useRef } from "react";
import { Text } from "@haku/ui/components/text";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";

import { animate, beginFrame } from "./canvas";
import { envelopeCells, poseAt } from "./envelope-cells";

const fontSize = 8;

/** Draws the envelope as it is after `seconds`. */
function draw(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D, seconds: number) {
  const { width, height } = beginFrame(canvas, context, fontSize);
  context.textAlign = "center";
  context.textBaseline = "middle";
  for (const cell of envelopeCells(width, height, poseAt(seconds))) {
    context.globalAlpha = cell.alpha;
    context.fillText(cell.char, cell.x, cell.y);
  }
}

/**
 * An envelope drawn in ASCII, turning slowly in space. It is decoration, so assistive technology
 * skips it. Under reduced motion it stays still, showing its front. It stops while off screen. Its
 * size comes from CSS alone, so the prerendered page already holds its place.
 */
export function SpinningEnvelope() {
  const ref = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    return animate(canvas, reducedMotion, (seconds) => draw(canvas, context, seconds));
  }, [reducedMotion]);

  return (
    <Text
      render={<div />}
      aria-hidden="true"
      className="pointer-events-none w-full max-w-64 sm:max-w-80"
    >
      <canvas ref={ref} className="envelope-glow block aspect-4/3 w-full" />
    </Text>
  );
}
