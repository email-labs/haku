/** The large ASCII icons: their drawings, how each one moves, and the characters of one frame. */

/** What is drawn of an icon, in cells. */
export const iconGrid = { columns: 18, rows: 12 };

/** How much of a cell is covered, from 0 to 1. Cells can lie between whole numbers. */
type Coverage = (column: number, row: number) => number;

/** Each character is the coverage of one cell, from 0 (empty) to z (full), in base 36. */
const globe = drawing([
  "000000000220000000",
  "00002gryzzyrg20000",
  "000bwzpyzzypzwb000",
  "00bzv79zqqz97vzb00",
  "01wy60hzggzh06yw10",
  "07zxoouzrrzuooxz70",
  "07zxoouzrrzuooxz70",
  "01wy60hzggzh06yw10",
  "00bzv79zqqz97vzb00",
  "000bwzpyzzypzwb000",
  "00002gryzzyrg20000",
  "000000000220000000",
]);

const envelope = drawing([
  "000000000000000000",
  "002abbbbbbbbbba200",
  "09xzzzzzzzzzzzzx90",
  "0mzzq82222227qzzm0",
  "0mzoxzm5005mzxozm0",
  "0mza2ixylkyxi2azm0",
  "0mza003kyyk300azm0",
  "0mza0000330000azm0",
  "0mzd2222222222dzm0",
  "09xzzzzzzzzzzzzx90",
  "002abbbbbbbbbba200",
  "000000000000000000",
]);

/** Three lines, each with a knob on it. The knobs move, so they are drawn apart from the lines. */
const sliderLines = drawing([
  "000000000000000000",
  "0cccccccccccccccc0",
  "000000000000000000",
  "000000000000000000",
  "000000000000000000",
  "0cccccccccccccccc0",
  "000000000000000000",
  "000000000000000000",
  "000000000000000000",
  "0cccccccccccccccc0",
  "000000000000000000",
  "000000000000000000",
]);
const sliderKnobs = drawing([
  "0000zzz00000000000",
  "0000zzz00000000000",
  "0000zzz00000000000",
  "000000000000000000",
  "00000000000zzz0000",
  "00000000000zzz0000",
  "00000000000zzz0000",
  "000000000000000000",
  "000000zzz000000000",
  "000000zzz000000000",
  "000000zzz000000000",
  "000000000000000000",
]);

/** Each icon `motion` of the way through its movement, from 0 to 1. It is at rest at both ends. */
const icons = {
  /** Turns once around its vertical axis. */
  globe: (motion: number): Coverage => {
    const middle = (iconGrid.columns - 1) / 2;
    const eased = motion < 0.5 ? 2 * motion ** 2 : 1 - 2 * (1 - motion) ** 2;
    const facing = Math.cos(2 * Math.PI * eased);
    // Edge on, it would vanish.
    const width = Math.abs(facing) < 0.1 ? 0.1 : facing;
    return (column, row) => globe(middle + (column - middle) / width, row);
  },
  /** Shakes from side to side twice, less and less. */
  mail: (motion: number): Coverage => {
    const shift = 1.4 * Math.sin(4 * Math.PI * motion) * (1 - motion);
    return (column, row) => envelope(column - shift, row);
  },
  /** Slides each knob away along its line and back, one after another. */
  settings: (motion: number): Coverage => {
    const shifts = [6, -7, 5].map((reach, line) => {
      const own = Math.min(1, Math.max(0, (motion - line * 0.12) / 0.76));
      return reach * Math.sin(Math.PI * own);
    });
    return (column, row) =>
      Math.max(
        sliderLines(column, row),
        sliderKnobs(column - (shifts[Math.floor(row / 4)] ?? 0), row),
      );
  },
};

/** An icon that can be drawn large. */
export type AsciiIconName = keyof typeof icons;

/** How long an icon takes to assemble, and then to move once, in seconds. */
export const assembleSeconds = 0.6;
const motionSeconds = 1.4;
/** A faint band of light crosses the icon this often, in seconds. */
const bandSeconds = 3.6;

const ramp = ["", "·", ":", "-", "=", "+", "@"] as const;

/** Reads coverage between cells from the four around it. */
function drawing(rows: readonly string[]): Coverage {
  const covered = rows.map((row) => Array.from(row, (character) => parseInt(character, 36) / 35));
  const at = (column: number, row: number) => covered[row]?.[column] ?? 0;
  return (column, row) => {
    const left = Math.floor(column);
    const top = Math.floor(row);
    const across = column - left;
    const down = row - top;
    return (
      at(left, top) * (1 - across) * (1 - down) +
      at(left + 1, top) * across * (1 - down) +
      at(left, top + 1) * (1 - across) * down +
      at(left + 1, top + 1) * across * down
    );
  };
}

/** A number from 0 to 1 that is always the same for the same cell and `step`. */
function noise(column: number, row: number, step: number) {
  const wave = Math.sin(column * 12.9898 + row * 78.233 + step * 37.719) * 43758.5453;
  return wave - Math.floor(wave);
}

/** The place of a cell's character in the ramp, without any light on it. */
function levelOf(coverage: number) {
  if (coverage >= 0.5) return 6;
  if (coverage >= 0.28) return 5;
  return coverage >= 0.14 ? 2 : 0;
}

/** One moment of an icon. */
export type IconMoment = {
  /** Seconds since it began to assemble, or undefined for the still drawing. */
  readonly seconds: number | undefined;
  /** When its movement last began, in the same seconds. */
  readonly movedAt: number;
  /** The pointer, in cells, or undefined when it is not near. */
  readonly pointer: { readonly column: number; readonly row: number } | undefined;
};

/** How brightly a cell is lit, from 0 to 1, by the passing band and by the pointer. */
function lightOn(column: number, row: number, { seconds, pointer }: IconMoment) {
  if (seconds === undefined) return 0;
  const { columns, rows } = iconGrid;
  const band = ((seconds / bandSeconds) % 1) * 1.6 - 0.3;
  const fromBand = Math.abs((column / columns) * 0.7 + (row / rows) * 0.3 - band) / 0.12;
  // A cell is taller than it is wide.
  const fromPointer = pointer
    ? Math.hypot((column - pointer.column) * 0.7, row - pointer.row) / 3.2
    : 1;
  return Math.max(0, 1 - Math.min(fromBand, fromPointer));
}

/** The characters of an icon at one moment, each with its cell and opacity. */
export function iconCells(name: AsciiIconName, moment: IconMoment) {
  const { seconds, movedAt } = moment;
  const motion = seconds === undefined ? 0 : (seconds - movedAt) / motionSeconds;
  const moving = icons[name](motion > 0 && motion < 1 ? motion : 0);
  const cells: { column: number; row: number; char: string; alpha: number }[] = [];
  for (let row = 0; row < iconGrid.rows; row += 1) {
    for (let column = 0; column < iconGrid.columns; column += 1) {
      const coverage = moving(column, row);
      const across = (column / iconGrid.columns + row / iconGrid.rows) / 2;
      const settlesAt = (across * 0.7 + noise(column, row, 0) * 0.3) * assembleSeconds;
      let level = levelOf(coverage);
      let alpha = level === 6 ? 0.9 : 0.6;
      if (seconds !== undefined && seconds < settlesAt) {
        const scrambled = noise(column, row, 1 + Math.floor(seconds * 24));
        level = coverage > 0.03 || scrambled < 0.12 ? 1 + Math.floor(scrambled * 6) : 0;
        alpha = 0.35 + scrambled * 0.4;
      } else {
        const light = lightOn(column, row, moment);
        if (level > 0) level = Math.min(6, level + Math.round(light * 2));
        alpha += (1 - alpha) * light;
      }
      const char = ramp[level];
      if (char) cells.push({ column, row, char, alpha });
    }
  }
  return cells;
}
