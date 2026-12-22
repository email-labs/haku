// PROTOTYPE (#273): the glowing ASCII icon of a page. Throwaway; never merge to main.
// From the ASCII icon prototype on feat/ascii-icons-prototype (#210).
import { useEffect, useRef } from "react";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";

import type { PageKey } from "./ascii-icons";
import { ASSEMBLE_SECONDS, CELL, RIPPLE_SECONDS, VIEW, drawFrame } from "./ascii-motion";

/** One play of an icon's motion lasts this long. */
const PLAY_SECONDS = 1.4;
/** A shimmer band crosses the icon once every this many seconds. */
const SHIMMER_SECONDS = 3.6;
const FRAME_MS = 1000 / 24;
/** How far outside the icon, in CSS pixels, the pointer starts to light it. */
const REACH_PX = 24;

/** Light around the characters: a tight halo and a wide one, as strong as the theme's glow. */
const GLOW = [
  "drop-shadow(0 0 calc(2px * var(--glow-k)) color-mix(in oklch, currentColor calc(50% * var(--glow-k)), transparent))",
  "drop-shadow(0 0 calc(12px * var(--glow-k)) color-mix(in oklch, currentColor calc(32% * var(--glow-k)), transparent))",
].join(" ");

/**
 * A page's subject in glowing characters. It assembles when the page opens and plays its motion,
 * then a band of light crosses it now and then. It plays again when the page's header is hovered,
 * leaves a fading trail as it moves, lights up near the pointer and sends out a ring on a click.
 * It is decoration, so assistive technology skips it. Under reduced motion it is one still frame.
 */
export function PageArt({ page, className }: { page: PageKey; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const width = VIEW.cols * CELL.width;
    const height = VIEW.rows * CELL.height;
    const jitter = Array.from({ length: VIEW.row + VIEW.rows }, () =>
      Array.from({ length: VIEW.col + VIEW.cols }, () => Math.random()),
    );
    const trail = new Float32Array(VIEW.cols * VIEW.rows);
    let pointer: { x: number; y: number } | null = null;
    let rippleFrom: { x: number; y: number; at: number } | null = null;
    const born = performance.now();
    /** When the motion last began. The first waits until the icon has assembled. */
    let playFrom: number | null = reduced ? null : born + ASSEMBLE_SECONDS * 1000;
    const offset = Math.random();
    let raf = 0;
    let last = 0;

    const fit = () => {
      const s = (window.devicePixelRatio * canvas.clientWidth) / width;
      canvas.width = width * s;
      canvas.height = height * s;
      ctx.setTransform(s, 0, 0, s, 0, 0);
    };

    const paint = (now: number) => {
      const age = reduced ? Infinity : (now - born) / 1000;
      const p = playFrom === null ? null : (now - playFrom) / 1000 / PLAY_SECONDS;
      const play = !reduced && p !== null && p >= 0 && p <= 1 ? p : null;
      if (p !== null && p > 1) playFrom = null;
      const band = !reduced ? ((now / 1000 / SHIMMER_SECONDS + offset) % 1) * 1.6 - 0.3 : null;
      const rt = rippleFrom === null ? null : (now - rippleFrom.at) / 1000;
      if (rt !== null && rt > RIPPLE_SECONDS) rippleFrom = null;
      const ripple = rippleFrom && rt !== null ? { x: rippleFrom.x, y: rippleFrom.y, t: rt } : null;
      const sparkle = !reduced;
      const style = getComputedStyle(canvas);
      drawFrame(
        ctx,
        page,
        { age, play, shimmer: band, jitter, trail, pointer, ripple, sparkle },
        style.color,
        style.fontFamily,
      );
    };

    const tick = (now: number) => {
      raf = 0;
      if (now - last >= FRAME_MS) {
        last = now;
        paint(now);
      }
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };

    fit();
    paint(performance.now());
    if (!reduced) start();

    const host = canvas.closest("[data-slot=page-header]") ?? canvas;
    const enter = () => {
      if (reduced) return paint(performance.now());
      if (playFrom === null) playFrom = performance.now();
      start();
    };
    /** A client point in view cells. */
    const toCells = (clientX: number, clientY: number) => {
      const box = canvas.getBoundingClientRect();
      return {
        x: ((clientX - box.left) / box.width) * VIEW.cols - 0.5,
        y: ((clientY - box.top) / box.height) * VIEW.rows - 0.5,
      };
    };
    // The pointer lights the icon from just outside it, so it seems to lean towards the cursor.
    const move = (e: PointerEvent) => {
      if (reduced) return;
      const box = canvas.getBoundingClientRect();
      const near =
        e.clientX > box.left - REACH_PX &&
        e.clientX < box.right + REACH_PX &&
        e.clientY > box.top - REACH_PX &&
        e.clientY < box.bottom + REACH_PX;
      const next = near ? toCells(e.clientX, e.clientY) : null;
      if (next === null && pointer === null) return;
      pointer = next;
      start();
    };
    // A click sends a ring out from where it landed, or from the middle for a keyboard press.
    const click = (e: Event) => {
      if (reduced) return;
      const at =
        e instanceof MouseEvent && e.detail > 0
          ? toCells(e.clientX, e.clientY)
          : { x: (VIEW.cols - 1) / 2, y: (VIEW.rows - 1) / 2 };
      rippleFrom = { ...at, at: performance.now() };
      start();
    };
    window.addEventListener("pointermove", move, { passive: true });
    canvas.addEventListener("click", click);
    host.addEventListener("mouseenter", enter);
    // The theme class on <html> changes the text colour.
    const theme = new MutationObserver(() => paint(performance.now()));
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    // The icon is smaller on a phone, and a browser zoom changes its pixels.
    const resize = new ResizeObserver(() => {
      fit();
      paint(performance.now());
    });
    resize.observe(canvas);

    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener("mouseenter", enter);
      canvas.removeEventListener("click", click);
      window.removeEventListener("pointermove", move);
      theme.disconnect();
      resize.disconnect();
    };
  }, [page, reduced]);

  return (
    <Text
      render={<span />}
      aria-hidden="true"
      tone="foreground"
      className={cn("block shrink-0", className)}
    >
      <canvas
        ref={ref}
        className="block w-full"
        style={{
          aspectRatio: (VIEW.cols * CELL.width) / (VIEW.rows * CELL.height),
          filter: GLOW,
        }}
      />
    </Text>
  );
}
