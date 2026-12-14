// Extended coverage renderer:
// - Large sizes: reuses AsciiIcon from ../../ascii-icons where the icon exists in coverage.ts,
//   and runs the exact same 18x12 coverage-ASCII canvas pipeline for the 6 extra icons.
// - Small sizes (16px, 20px): keeps icons in real CommitMono characters by rendering derived
//   quadrant-block, braille-dot, or reduced-ASCII-ramp grids at exact CSS pixel dimensions.

import { useEffect, useRef } from "react";
import { cn } from "cn";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";

import { AsciiIcon } from "../../ascii-icons/ascii-icon";
import { ASSEMBLE_SECONDS, CELL, GRID, RIPPLE_SECONDS } from "../../ascii-icons/motion";
import type { ExtraIconName } from "./extra-coverage";
import {
  EXISTING_ASCII_MAP,
  deriveSmallGrid,
  getCoverageMatrix,
  type SmallCharset,
  type SmallIconName,
} from "./small-grid";

// CommitMono metrics (UPM = 1000): advance = 600, ascent = 900, descent = -200 (line = 1100).
const ADVANCE_EM = 0.6;
const LINE_EM = 1.1;
const BASELINE_CENTER_EM = 0.35; // (900 + (-200)) / 2 / 1000

/**
 * Small ASCII icon rendered in real CommitMono characters (quadrant blocks, braille dots, or
 * reduced ASCII ramp), derived directly from the 14x20 coverage.ts matrix.
 * Sized in exact CSS pixels so the character grid stays crisp despite the 112.5% root font size.
 */
export function SmallAsciiIcon({
  name,
  charset,
  size = 16,
  active = false,
  className,
}: {
  name: SmallIconName;
  charset: SmallCharset;
  /** Exact square box in CSS px (e.g. 16 or 20). */
  size?: number;
  active?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const derived = deriveSmallGrid(name, charset);
    const { cols, rows, lines, density } = derived;

    const paint = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const color = getComputedStyle(canvas).color;
      ctx.fillStyle = color;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";

      if (charset === "quadrant") {
        // Fit the 8x5 block grid into the square using exact CommitMono advance/line ratio
        // so adjacent quadrant glyphs touch cleanly without hairline seams.
        const fs = Math.min(size / (cols * ADVANCE_EM), size / (rows * LINE_EM));
        const cellW = fs * ADVANCE_EM;
        const cellH = fs * LINE_EM;
        const ox = (size - cols * cellW) / 2;
        const oy = (size - rows * cellH) / 2;
        ctx.font = `400 ${fs}px "Commit Mono", ui-monospace, monospace`;
        ctx.globalAlpha = 1;
        for (let r = 0; r < rows; r += 1) {
          const rowStr = lines[r]!;
          const y = oy + (r + 0.5) * cellH + fs * BASELINE_CENTER_EM;
          for (let c = 0; c < cols; c += 1) {
            const ch = rowStr[c];
            if (!ch || ch === " ") continue;
            ctx.fillText(ch, ox + (c + 0.5) * cellW, y);
          }
        }
      } else if (charset === "braille") {
        // 6x3 Braille = 12x12 square dot matrix. Weight 700 maximizes 16px dot contrast in CommitMono.
        const fs = Math.min(size / (cols * ADVANCE_EM), size / (rows * LINE_EM));
        const cellW = fs * ADVANCE_EM;
        const cellH = fs * LINE_EM;
        const ox = (size - cols * cellW) / 2;
        const oy = (size - rows * cellH) / 2;
        ctx.font = `700 ${fs}px "Commit Mono", ui-monospace, monospace`;
        ctx.globalAlpha = 1;
        for (let r = 0; r < rows; r += 1) {
          const rowStr = lines[r]!;
          const y = oy + (r + 0.5) * cellH + fs * BASELINE_CENTER_EM;
          for (let c = 0; c < cols; c += 1) {
            const ch = rowStr[c];
            if (!ch || ch === " ") continue;
            ctx.fillText(ch, ox + (c + 0.5) * cellW, y);
          }
        }
      } else {
        // Control: original coverage ramp (·:+@) shrunk into the same square.
        const cellW = size / cols;
        const cellH = size / rows;
        const fs = Math.min(cellW / ADVANCE_EM, cellH * 0.95);
        ctx.font = `700 ${fs}px "Commit Mono", ui-monospace, monospace`;
        for (let r = 0; r < rows; r += 1) {
          const rowStr = lines[r]!;
          const y = (r + 0.5) * cellH + fs * BASELINE_CENTER_EM;
          for (let c = 0; c < cols; c += 1) {
            const ch = rowStr[c];
            if (!ch || ch === " ") continue;
            const d = density[r]?.[c] ?? 0;
            ctx.globalAlpha = d >= 0.45 ? 0.95 : 0.72;
            ctx.fillText(ch, (c + 0.5) * cellW, y);
          }
        }
      }
      ctx.globalAlpha = 1;
    };

    let cancelled = false;
    const timers: number[] = [];
    // Repaint now, after mount/theme effects settle, and after CSS color transitions finish
    // (Button uses `transition-all`, so reading getComputedStyle on frame 0 sees the old color).
    const scheduleRepaint = () => {
      if (cancelled) return;
      paint();
      timers.push(window.setTimeout(() => !cancelled && paint(), 40));
      timers.push(window.setTimeout(() => !cancelled && paint(), 200));
    };

    scheduleRepaint();
    void document.fonts.ready.then(() => {
      if (!cancelled) scheduleRepaint();
    });

    // Repaint when theme class, DPR, or interactive host state changes currentColor.
    const host = canvas.closest("button, a") ?? canvas;
    const repaintLater = () => requestAnimationFrame(() => !cancelled && paint());
    const theme = new MutationObserver(() => scheduleRepaint());
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    const dprMq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprMq.addEventListener("change", paint);
    host.addEventListener("mouseenter", repaintLater);
    host.addEventListener("mouseleave", repaintLater);
    host.addEventListener("focus", repaintLater);
    host.addEventListener("blur", repaintLater);
    host.addEventListener("transitionend", paint);

    return () => {
      cancelled = true;
      for (const id of timers) clearTimeout(id);
      theme.disconnect();
      dprMq.removeEventListener("change", paint);
      host.removeEventListener("mouseenter", repaintLater);
      host.removeEventListener("mouseleave", repaintLater);
      host.removeEventListener("focus", repaintLater);
      host.removeEventListener("blur", repaintLater);
      host.removeEventListener("transitionend", paint);
    };
  }, [name, charset, size, active]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cn("block shrink-0", className)}
      style={{ width: size, height: size }}
    />
  );
}

// ---- Large coverage-ASCII fallback for the 6 icons missing from ascii-icons/coverage.ts ----

const LEVELS = [" ", "·", ":", "-", "=", "+", "@"];
const VIEW = { col: 1, row: 1, cols: 18, rows: 12 };
const PLAY_SECONDS = 1.4;
const SHIMMER_SECONDS = 3.6;
const FRAME_MS = 1000 / 24;
const REACH_PX = 24;
const TRAIL_KEEP = 0.72;
const CX = 9.5;
const CY = 6.5;

type Map2 = (x: number, y: number) => [number, number];
type Layer = { map: Map2; r0: number; r1: number; c0: number; c1: number; a: number };

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);
const hump = (p: number) => Math.sin(Math.PI * clamp(p));
const still: Map2 = (x, y) => [x, y];
const shift =
  (dx: number, dy: number): Map2 =>
  (x, y) => [x - dx, y - dy];
const rot = (deg: number, cx: number, cy: number): Map2 => {
  const a = (-deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return (x, y) => {
    const dx = (x - cx) * CELL.width;
    const dy = (y - cy) * CELL.height;
    return [cx + (dx * c - dy * s) / CELL.width, cy + (dx * s + dy * c) / CELL.height];
  };
};
const scale =
  (sx: number, sy: number, cx: number, cy: number): Map2 =>
  (x, y) => [cx + (x - cx) / sx, cy + (y - cy) / sy];
const part = (map: Map2, own: Partial<Omit<Layer, "map">> = {}): Layer => ({
  map,
  r0: 0,
  r1: GRID.rows - 1,
  c0: 0,
  c1: GRID.cols - 1,
  a: 1,
  ...own,
});

const EXTRA_MOTION: Record<ExtraIconName, (p: number) => Layer[]> = {
  copy: (p) => [
    part(still, { r1: 8, c1: 8 }),
    part(shift(1.2 * hump(p), 0.9 * hump(p)), { r0: 4, c0: 6 }),
  ],
  refresh: (p) => [part(rot(360 * ease(p), CX, CY))],
  filter: (p) => [part(shift(0, 1.1 * hump(p)))],
  eye: (p) => [part(scale(1, Math.max(0.15, 1 - 0.85 * hump(p * 2)), CX, CY))],
  "eye-off": (p) => [part(shift(0.8 * Math.sin(4 * Math.PI * p) * (1 - p), 0))],
  sidebar: (p) => [
    part(still, { c1: 4 }),
    part(shift(1.6 * hump(p), 0), { c0: 5, c1: 9 }),
    part(still, { c0: 10 }),
  ],
};

function bilinear(
  cov: number[][],
  sx: number,
  sy: number,
  keep: (cx: number, cy: number) => boolean,
) {
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const taps: [number, number, number][] = [
    [x0, y0, (1 - fx) * (1 - fy)],
    [x0 + 1, y0, fx * (1 - fy)],
    [x0, y0 + 1, (1 - fx) * fy],
    [x0 + 1, y0 + 1, fx * fy],
  ];
  let v = 0;
  for (const [cx, cy, w] of taps) if (w > 0 && keep(cx, cy)) v += (cov[cy]?.[cx] ?? 0) * w;
  return v;
}

const fullLevel = (v: number) => (v >= 0.5 ? 6 : v >= 0.28 ? 5 : v >= 0.14 ? 2 : 0);

function ExtraAsciiIcon({
  name,
  size = 64,
  active = false,
  shimmer = false,
  className,
}: {
  name: ExtraIconName;
  size?: number;
  active?: boolean;
  shimmer?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = usePrefersReducedMotion();
  const playFrom = useRef<number | null>(null);
  const wake = useRef<() => void>(() => {});
  const activeRef = useRef(active);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const cov = getCoverageMatrix(name);
    const width = VIEW.cols * CELL.width;
    const height = VIEW.rows * CELL.height;
    const jitter = Array.from({ length: GRID.rows }, () =>
      Array.from({ length: GRID.cols }, () => Math.random()),
    );
    const trail = new Float32Array(VIEW.cols * VIEW.rows);
    let pointer: { x: number; y: number } | null = null;
    let rippleFrom: { x: number; y: number; at: number } | null = null;
    const born = performance.now();
    const offset = Math.random();
    let raf = 0;
    let last = 0;

    const fit = () => {
      const s = window.devicePixelRatio || 1;
      canvas.width = width * s;
      canvas.height = height * s;
      ctx.setTransform(s, 0, 0, s, 0, 0);
    };

    const paint = (now: number) => {
      const age = reduced ? Infinity : (now - born) / 1000;
      const p = playFrom.current === null ? null : (now - playFrom.current) / 1000 / PLAY_SECONDS;
      const play = !reduced && p !== null && p <= 1 ? p : null;
      if (p !== null && p > 1) playFrom.current = null;
      const band =
        !reduced && shimmer ? ((now / 1000 / SHIMMER_SECONDS + offset) % 1) * 1.6 - 0.3 : null;
      const rt = rippleFrom === null ? null : (now - rippleFrom.at) / 1000;
      if (rt !== null && rt > RIPPLE_SECONDS) rippleFrom = null;
      const ripple = rippleFrom && rt !== null ? { x: rippleFrom.x, y: rippleFrom.y, t: rt } : null;
      const sparkle = !reduced && activeRef.current;

      const layers = play === null ? [part(still)] : EXTRA_MOTION[name](play);
      ctx.clearRect(0, 0, width, height);
      ctx.font = `700 8.4px "Commit Mono", ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = getComputedStyle(canvas).color;

      let fading = false;
      for (let r = 0; r < VIEW.rows; r += 1) {
        for (let c = 0; c < VIEW.cols; c += 1) {
          const row = r + VIEW.row;
          const col = c + VIEW.col;
          const x = c * CELL.width + CELL.width / 2;
          const y = (r + 1) * CELL.height - 2;
          const settle =
            (c / VIEW.cols + r / VIEW.rows) * 0.35 + (jitter[row]?.[col] ?? 0) * 0.25;
          if (age < settle) {
            if ((cov[row]?.[col] ?? 0) < 0.03 && Math.random() > 0.12) continue;
            ctx.globalAlpha = 0.35 + 0.4 * Math.random();
            ctx.fillText(LEVELS[1 + Math.floor(Math.random() * 6)] ?? "@", x, y);
            continue;
          }
          let v = 0;
          for (const layer of layers) {
            const [sx, sy] = layer.map(col, row);
            const sv =
              bilinear(
                cov,
                sx,
                sy,
                (cx, cy) =>
                  cy >= layer.r0 && cy <= layer.r1 && cx >= layer.c0 && cx <= layer.c1,
              ) * layer.a;
            if (sv > v) v = sv;
          }
          const idx = r * VIEW.cols + c;
          const ghost = Math.max(v, (trail[idx] ?? 0) * TRAIL_KEEP);
          trail[idx] = ghost;
          if (ghost - v > 0.04) fading = true;

          let lvl = fullLevel(v);
          let lift = 0;
          if (band !== null) {
            lift = clamp(1 - Math.abs((c / VIEW.cols) * 0.7 + (r / VIEW.rows) * 0.3 - band) / 0.12);
          }
          if (pointer) {
            const d = Math.hypot((c - pointer.x) * 0.7, r - pointer.y);
            lift = Math.max(lift, clamp(1 - d / 3.2));
          }
          let ring = 0;
          if (ripple) {
            const d = Math.hypot((c - ripple.x) * 0.7, r - ripple.y);
            const radius = (ripple.t / RIPPLE_SECONDS) * VIEW.cols * 0.75;
            ring = clamp(1 - Math.abs(d - radius) / 1.3) * (1 - ripple.t / RIPPLE_SECONDS);
            lift = Math.max(lift, ring);
          }
          if (lift > 0) {
            if (lvl === 0 && v > 0.02 && lift > 0.4) lvl = 1;
            else if (lvl > 0 && lvl < 6) lvl = Math.min(6, lvl + Math.round(lift * 2));
          }
          if (sparkle && lvl >= 5 && Math.random() < 0.012) lvl = 1 + Math.floor(Math.random() * 5);

          if (lvl > 0) {
            ctx.globalAlpha = lvl === 6 ? 0.82 + 0.18 * lift : 0.7 + 0.3 * lift;
            ctx.fillText(LEVELS[lvl] ?? "@", x, y);
          } else if (ring > 0.35) {
            ctx.globalAlpha = 0.5 * ring;
            ctx.fillText(LEVELS[ring > 0.7 ? 3 : 2] ?? ":", x, y);
          } else if (ghost - v > 0.14) {
            ctx.globalAlpha = 0.25 + 0.35 * clamp((ghost - v) * 1.5);
            ctx.fillText(LEVELS[ghost - v > 0.4 ? 2 : 1] ?? "·", x, y);
          }
        }
      }
      ctx.globalAlpha = 1;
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

    const host = canvas.closest("button, a") ?? canvas;
    const enter = () => {
      if (reduced) return paint(performance.now());
      if (playFrom.current === null) playFrom.current = performance.now();
      start();
    };
    const leave = () => requestAnimationFrame((now) => paint(now));
    const toCells = (clientX: number, clientY: number) => {
      const box = canvas.getBoundingClientRect();
      return {
        x: ((clientX - box.left) / box.width) * VIEW.cols - 0.5,
        y: ((clientY - box.top) / box.height) * VIEW.rows - 0.5,
      };
    };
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
    host.addEventListener("click", click);
    host.addEventListener("mouseenter", enter);
    host.addEventListener("mouseleave", leave);
    host.addEventListener("focus", enter);
    const theme = new MutationObserver(() => paint(performance.now()));
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    const dpr = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const refit = () => {
      fit();
      paint(performance.now());
    };
    dpr.addEventListener("change", refit);
    void document.fonts.ready.then(() => paint(performance.now()));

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
  }, [name, reduced, shimmer]);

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
      style={{ width: size, height: (size * VIEW.rows * CELL.height) / (VIEW.cols * CELL.width) }}
    />
  );
}

/**
 * Large coverage-ASCII icon: delegates directly to AsciiIcon from ../../ascii-icons when the icon
 * exists in coverage.ts, and uses the identical pipeline for the 6 extra icons.
 */
export function LargeCoverageIcon({
  name,
  size = 56,
  active = false,
  shimmer = false,
  className,
}: {
  name: SmallIconName;
  size?: number;
  active?: boolean;
  shimmer?: boolean;
  className?: string;
}) {
  const existing = EXISTING_ASCII_MAP[name];
  const extraClass = className ? { className } : {};
  if (existing) {
    return (
      <AsciiIcon name={existing} size={size} active={active} shimmer={shimmer} {...extraClass} />
    );
  }
  return (
    <ExtraAsciiIcon
      name={name as ExtraIconName}
      size={size}
      active={active}
      shimmer={shimmer}
      {...extraClass}
    />
  );
}
