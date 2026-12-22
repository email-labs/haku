// PROTOTYPE (#273): unified family of 10 animated ASCII page-header icons and matching sidebar marks. Throwaway; never merge to main.
import { useEffect, useRef } from "react";
import { Text } from "@haku/ui/components/text";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";
import { beginFrame, repaintOnChange } from "../../../site/ascii-canvas";

export type PageIconKind =
  | "accounts"
  | "domains"
  | "sending"
  | "metrics"
  | "logs"
  | "api-keys"
  | "webhooks"
  | "users"
  | "settings"
  | "deployment-settings";

interface Cell {
  col: number;
  row: number;
  char: string;
  alpha: number;
}

const COLS = 11;
const ROWS = 6;
const FONT_SIZE = 7;
/** Calm, slow tempo shared across the whole icon family. */
const FRAME_MS = 1000 / 12;

function setCell(map: Map<string, Cell>, col: number, row: number, char: string, alpha = 0.85) {
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return;
  map.set(`${col},${row}`, { col, row, char, alpha });
}

function drawLines(
  map: Map<string, Cell>,
  lines: readonly string[],
  alpha = 0.85,
  offsetCol = 0,
  offsetRow = 0,
) {
  for (let r = 0; r < lines.length; r++) {
    const line = lines[r]!;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c]!;
      if (ch !== " ") setCell(map, c + offsetCol, r + offsetRow, ch, alpha);
    }
  }
}

/**
 * Computes the character cells for a given icon at normalized phase `t` in [0, 1).
 * `t = 0` is always a crisp, legible still frame (also used under prefers-reduced-motion).
 */
function iconCells(kind: PageIconKind, t: number): Cell[] {
  const map = new Map<string, Cell>();

  switch (kind) {
    case "accounts": {
      // Envelope with a quiet travelling highlight along the V-flap
      drawLines(
        map,
        [
          "+---------+",
          "|\\       /|",
          "| \\     / |",
          "|  \\___/  |",
          "|         |",
          "+---------+",
        ],
        0.72,
      );
      const step = Math.floor(t * 8) % 8;
      const flapPath: readonly [number, number, string][] = [
        [1, 1, "\\"],
        [2, 2, "\\"],
        [3, 3, "\\"],
        [4, 3, "_"],
        [5, 3, "_"],
        [6, 3, "_"],
        [7, 3, "/"],
        [8, 2, "/"],
        [9, 1, "/"],
      ];
      const active = flapPath[step % flapPath.length]!;
      setCell(map, active[0], active[1], active[2], 1);
      // Subtle seal dot in center
      const pulse = 0.45 + 0.5 * Math.sin(t * Math.PI * 2);
      setCell(map, 5, 4, ".", pulse);
      break;
    }

    case "domains": {
      // Rotating ASCII globe: outer meridian + shifting longitude arc
      drawLines(
        map,
        [
          "  .-----.  ",
          " /       \\ ",
          "|----+----|",
          "|         |",
          " \\       / ",
          "  '-----'  ",
        ],
        0.72,
      );
      // Equator subtle dashes
      for (let c = 1; c <= 9; c++) {
        setCell(map, c, 2, c === 5 ? "+" : "-", 0.48);
      }
      // Rotating meridian curve
      const offset = Math.round(Math.sin(t * Math.PI * 2) * 2);
      const cx = 5 + offset;
      setCell(map, cx, 0, ".", 0.95);
      setCell(map, cx, 1, offset < 0 ? "(" : offset > 0 ? ")" : "|", 0.95);
      setCell(map, cx, 2, "+", 1);
      setCell(map, cx, 3, offset < 0 ? "(" : offset > 0 ? ")" : "|", 0.95);
      setCell(map, cx, 4, offset < 0 ? "(" : offset > 0 ? ")" : "|", 0.85);
      setCell(map, cx, 5, "'", 0.95);
      break;
    }

    case "sending": {
      // Paper plane / outgoing packet moving across a subtle trail
      const shift = Math.floor(t * 6) % 6;
      const trailCols = [0, 1, 2, 3];
      for (const c of trailCols) {
        const a = ((c + shift) % 4 === 0 ? 0.9 : 0.3);
        setCell(map, c, 2, "-", a);
        setCell(map, c, 3, ".", a * 0.8);
      }
      const head = 4 + (shift % 2);
      drawLines(
        map,
        [
          "  \\   ",
          "---\\  ",
          "====> ",
          "---/  ",
          "  /   ",
        ],
        0.9,
        head - 1,
        0,
      );
      break;
    }

    case "metrics": {
      // 4-bar equalizer / chart breathing slowly on a baseline
      const baseHeights = [2, 4, 3, 5];
      const cols = [2, 4, 6, 8];
      for (let c = 0; c < COLS; c++) {
        setCell(map, c, 5, "-", 0.5);
      }
      setCell(map, 0, 5, "+", 0.75);
      for (let r = 0; r < 5; r++) {
        setCell(map, 0, r, "|", 0.5);
      }
      for (let i = 0; i < cols.length; i++) {
        const wave = Math.round(Math.sin(t * Math.PI * 2 + i * 1.4) * 0.8);
        const h = Math.max(1, Math.min(5, baseHeights[i]! + wave));
        const col = cols[i]!;
        for (let r = 0; r < h; r++) {
          const row = 4 - r;
          setCell(map, col, row, r === h - 1 ? "#" : "|", r === h - 1 ? 1 : 0.75);
        }
      }
      break;
    }

    case "logs": {
      // Scrolling terminal log lines with a blinking cursor
      const patterns = [
        "> === --",
        "  ==== -",
        "> == ---",
        "  ===== ",
        "> === - ",
        "  == ===",
      ];
      const scroll = Math.floor(t * patterns.length) % patterns.length;
      for (let r = 0; r < 5; r++) {
        const line = patterns[(r + scroll) % patterns.length]!;
        const alpha = r === 4 ? 0.95 : 0.45 + r * 0.1;
        drawLines(map, [line], alpha, 1, r);
      }
      // Bottom prompt line with cursor
      setCell(map, 1, 5, ">", 0.9);
      const blink = Math.floor(t * 4) % 2 === 0;
      setCell(map, 3, 5, blink ? "_" : " ", 1);
      break;
    }

    case "api-keys": {
      // Classic horizontal key: bow on left, shaft + teeth on right, glint sweeping across
      drawLines(
        map,
        [
          " .--.      ",
          "| () |=====+",
          " '--'   | |",
          "        ' '",
        ],
        0.78,
        0,
        1,
      );
      const glint = 1 + (Math.floor(t * 10) % 10);
      const existing = map.get(`${glint},2`);
      if (existing) {
        setCell(map, glint, 2, existing.char, 1);
      }
      setCell(map, 2, 2, Math.floor(t * 4) % 2 === 0 ? "o" : "*", 0.95);
      break;
    }

    case "webhooks": {
      // Two nodes linked by a travelling pulse: [o]---> [o]
      drawLines(
        map,
        [
          " .-.   .-. ",
          "( o ) ( o )",
          " '-'   '-' ",
        ],
        0.72,
        0,
        1,
      );
      // Connecting arc & pulse
      const step = Math.floor(t * 6) % 6;
      const arc: readonly [number, number, string][] = [
        [3, 0, "-"],
        [4, 0, "-"],
        [5, 0, ">"],
        [6, 0, "-"],
        [7, 0, "-"],
        [5, 4, "<"],
      ];
      for (let i = 0; i < arc.length; i++) {
        const [c, r, ch] = arc[i]!;
        setCell(map, c, r, ch, i === step ? 1 : 0.35);
      }
      setCell(map, 4, 4, "-", 0.35);
      setCell(map, 6, 4, "-", 0.35);
      setCell(map, 2, 2, step < 3 ? "@" : "o", 1);
      setCell(map, 8, 2, step >= 3 ? "@" : "o", 1);
      break;
    }

    case "users": {
      // Two user silhouettes with a subtle active presence indicator
      drawLines(
        map,
        [
          "  .-.  .-. ",
          " ( o )( o )",
          "  '-'  '-' ",
          " /---\\/---\\",
          "|    ||    |",
        ],
        0.78,
        0,
        0,
      );
      const activeLeft = Math.floor(t * 2) % 2 === 0;
      setCell(map, 3, 1, activeLeft ? "@" : "o", activeLeft ? 1 : 0.65);
      setCell(map, 8, 1, !activeLeft ? "@" : "o", !activeLeft ? 1 : 0.65);
      break;
    }

    case "settings": {
      // Three horizontal sliders with knobs gliding gently
      const k1 = 2 + Math.round((Math.sin(t * Math.PI * 2) + 1) * 3);
      const k2 = 8 - Math.round((Math.sin(t * Math.PI * 2 + 2) + 1) * 3);
      const k3 = 2 + Math.round((Math.sin(t * Math.PI * 2 + 4) + 1) * 3);
      const rows = [1, 3, 5];
      const knobs = [k1, k2, k3];
      for (let i = 0; i < 3; i++) {
        const r = rows[i]!;
        for (let c = 1; c <= 9; c++) {
          setCell(map, c, r, "-", 0.45);
        }
        setCell(map, knobs[i]!, r, "#", 1);
      }
      break;
    }

    case "deployment-settings": {
      // Stacked server rack with quietly blinking status LEDs
      drawLines(
        map,
        [
          "+---------+",
          "| [=] ... |",
          "+---------+",
          "| [=] ... |",
          "+---------+",
          "| [=] ... |",
        ],
        0.75,
      );
      const activeRow = [1, 3, 5][Math.floor(t * 3) % 3]!;
      setCell(map, 3, activeRow, "#", 1);
      setCell(map, 7, activeRow, "*", 0.95);
      break;
    }
  }

  return Array.from(map.values());
}

function drawIcon(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  kind: PageIconKind,
  phase: number,
) {
  const { width, height } = beginFrame(canvas, context, FONT_SIZE);
  if (width === 0 || height === 0) return;
  context.textAlign = "center";
  context.textBaseline = "middle";
  const cellW = width / COLS;
  const cellH = height / ROWS;
  for (const cell of iconCells(kind, phase)) {
    context.globalAlpha = cell.alpha;
    context.fillText(cell.char, (cell.col + 0.5) * cellW, (cell.row + 0.5) * cellH);
  }
  context.globalAlpha = 1;
}

/**
 * Compact animated ASCII icon for a page header. Drawn in real monospace characters via
 * canvas in `currentColor`. Hidden from assistive technology, static under reduced motion,
 * paused off screen, and deterministic with zero layout shift.
 */
export function PageAsciiIcon({ kind }: { kind: PageIconKind }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    let seconds = 0;
    let frame = 0;
    let last: number | undefined;
    const cycleSeconds = 4.5;

    const paint = () => {
      const phase = reducedMotion ? 0 : (seconds % cycleSeconds) / cycleSeconds;
      drawIcon(canvas, context, kind, phase);
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      last ??= now;
      if (now - last < FRAME_MS) return;
      seconds += Math.min(now - last, 120) / 1000;
      last = now;
      paint();
    };

    paint();
    const unwatch = repaintOnChange(canvas, paint);
    let observer: IntersectionObserver | undefined;
    if (!reducedMotion) {
      observer = new IntersectionObserver(([entry]) => {
        cancelAnimationFrame(frame);
        last = undefined;
        if (entry?.isIntersecting) frame = requestAnimationFrame(tick);
      });
      observer.observe(canvas);
    }

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      unwatch();
    };
  }, [kind, reducedMotion]);

  return (
    <Text
      render={<span />}
      tone="muted"
      aria-hidden="true"
      className="pointer-events-none inline-flex h-9 w-12 shrink-0 items-center justify-center border border-border/70 bg-muted/20"
    >
      <canvas ref={ref} className="block h-full w-full" />
    </Text>
  );
}

/**
 * Matching small ASCII marks for the sidebar navigation items.
 * Each 2-character mark echoes its page's animated header icon.
 */
const SIDEBAR_MARKS: Record<PageIconKind, string> = {
  accounts: "<>",
  domains: "()",
  sending: ">>",
  metrics: "||",
  logs: ">_",
  "api-keys": "o-",
  webhooks: "~>",
  users: "oo",
  settings: "::",
  "deployment-settings": "==",
};

export function SidebarAsciiMark({
  kind,
  active,
}: {
  kind: PageIconKind;
  active?: boolean | undefined;
}) {
  return (
    <Text
      render={<span />}
      size="xs"
      tone={active ? "foreground" : "muted"}
      aria-hidden="true"
      className="inline-block w-5 shrink-0 text-center"
    >
      {SIDEBAR_MARKS[kind]}
    </Text>
  );
}
