import { useEffect, useRef } from "react";
import { cn } from "cn";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";

import type { AsciiIconName } from "./coverage";
import { ASSEMBLE_SECONDS, CELL, RIPPLE_SECONDS, drawFrame, gridOf, type Variant } from "./motion";

/** Below this width the full grid's characters are too small to read, so the small grid is drawn. */
const SMALL_BELOW = 56;
/** Below this width even the small grid's glyphs smudge, so its cells are drawn as square dots. */
const DOTS_BELOW = 32;

/** One play of an icon's motion lasts this long. */
const PLAY_SECONDS = 1.4;
/** A shimmer band crosses the icon once every this many seconds. */
const SHIMMER_SECONDS = 3.6;
const FRAME_MS = 1000 / 24;
/** How far outside the icon, in CSS pixels, the pointer starts to light it. */
const REACH_PX = 24;

/**
 * An ASCII icon drawn in the landing page's character field, in the current text colour. It
 * assembles when it mounts, plays its motion when its button or link is hovered or `active`
 * turns on, and shimmers while `shimmer` is on. A moving icon leaves a fading trail, the pointer
 * lights the cells near it, a click sends a ring through it, and an active icon now and then
 * flickers a cell. Under reduced motion it draws one still frame.
 */
export function AsciiIcon({
  name,
  size = 32,
  active = false,
  shimmer = false,
  className,
}: {
  name: AsciiIconName;
  /** Width in CSS pixels; the height follows the 14 × 20 cell. */
  size?: number;
  active?: boolean;
  shimmer?: boolean;
  className?: string;
}) {
  const variant: Variant = size < SMALL_BELOW ? "small" : "full";
  const dots = size < DOTS_BELOW;
  const view = gridOf(variant).view;
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = usePrefersReducedMotion();
  const playFrom = useRef<number | null>(null);
  const wake = useRef<() => void>(() => {});
  const activeRef = useRef(active);
  // Read while drawing, so toggling it never rebuilds the canvas and restarts the assemble.
  const shimmerRef = useRef(shimmer);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const grid = gridOf(variant);
    const width = grid.view.cols * CELL.width;
    const height = grid.view.rows * CELL.height;
    const jitter = Array.from({ length: grid.rows }, () =>
      Array.from({ length: grid.cols }, () => Math.random()),
    );
    const trail = new Float32Array(grid.view.cols * grid.view.rows);
    let pointer: { x: number; y: number } | null = null;
    let rippleFrom: { x: number; y: number; at: number } | null = null;
    const born = performance.now();
    const offset = Math.random();
    let raf = 0;
    let last = 0;

    const fit = () => {
      const s = window.devicePixelRatio;
      canvas.width = width * s;
      canvas.height = height * s;
      ctx.setTransform(s, 0, 0, s, 0, 0);
    };

    /** Draws now; returns whether anything is still moving. */
    const paint = (now: number) => {
      const age = reduced ? Infinity : (now - born) / 1000;
      const p = playFrom.current === null ? null : (now - playFrom.current) / 1000 / PLAY_SECONDS;
      const play = !reduced && p !== null && p <= 1 ? p : null;
      if (p !== null && p > 1) playFrom.current = null;
      const band =
        !reduced && shimmerRef.current
          ? ((now / 1000 / SHIMMER_SECONDS + offset) % 1) * 1.6 - 0.3
          : null;
      const rt = rippleFrom === null ? null : (now - rippleFrom.at) / 1000;
      if (rt !== null && rt > RIPPLE_SECONDS) rippleFrom = null;
      const ripple = rippleFrom && rt !== null ? { x: rippleFrom.x, y: rippleFrom.y, t: rt } : null;
      const sparkle = !reduced && activeRef.current;
      const style = getComputedStyle(canvas);
      const fading = drawFrame(
        ctx,
        name,
        variant,
        { age, play, shimmer: band, jitter, trail, pointer, ripple, sparkle },
        style.color,
        dots,
        style.fontFamily,
      );
      return (
        age < ASSEMBLE_SECONDS ||
        play !== null ||
        band !== null ||
        pointer !== null ||
        ripple !== null ||
        sparkle ||
        fading
      );
    };

    const tick = (now: number) => {
      raf = 0;
      if (now - last >= FRAME_MS) {
        last = now;
        if (!paint(now)) return;
      }
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    wake.current = start;

    fit();
    paint(performance.now());
    if (!reduced) start();

    // Hovering the control the icon sits in plays its motion; leaving it repaints the colour.
    const host = canvas.closest("button, a") ?? canvas;
    const enter = () => {
      if (reduced) return paint(performance.now());
      if (playFrom.current === null) playFrom.current = performance.now();
      start();
    };
    const leave = () => requestAnimationFrame((now) => paint(now));
    /** A client point in view cells. */
    const toCells = (clientX: number, clientY: number) => {
      const box = canvas.getBoundingClientRect();
      return {
        x: ((clientX - box.left) / box.width) * grid.view.cols - 0.5,
        y: ((clientY - box.top) / box.height) * grid.view.rows - 0.5,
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
          : { x: (grid.view.cols - 1) / 2, y: (grid.view.rows - 1) / 2 };
      rippleFrom = { ...at, at: performance.now() };
      start();
    };
    window.addEventListener("pointermove", move, { passive: true });
    host.addEventListener("click", click);
    host.addEventListener("mouseenter", enter);
    host.addEventListener("mouseleave", leave);
    host.addEventListener("focus", enter);
    // The theme class on <html> changes the text colour.
    const theme = new MutationObserver(() => paint(performance.now()));
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    const dpr = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const refit = () => {
      fit();
      paint(performance.now());
    };
    dpr.addEventListener("change", refit);

    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener("mouseenter", enter);
      host.removeEventListener("mouseleave", leave);
      host.removeEventListener("focus", enter);
      host.removeEventListener("click", click);
      window.removeEventListener("pointermove", move);
      theme.disconnect();
      dpr.removeEventListener("change", refit);
    };
  }, [name, reduced, variant, dots]);

  // Turning the shimmer on or off keeps drawing from where the icon is.
  useEffect(() => {
    shimmerRef.current = shimmer;
    wake.current();
  }, [shimmer]);

  // Becoming active plays the motion once, and repaints in the active colour.
  useEffect(() => {
    activeRef.current = active;
    wake.current();
    if (!active) return;
    playFrom.current = performance.now();
    wake.current();
  }, [active]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cn("block shrink-0", className)}
      style={{ width: size, height: (size * view.rows * CELL.height) / (view.cols * CELL.width) }}
    />
  );
}
