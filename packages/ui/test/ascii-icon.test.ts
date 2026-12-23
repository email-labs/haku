import { describe, expect, it } from "vitest";

import { type AsciiIconName, iconCells, iconGrid } from "../src/lib/ascii/icon-cells";

const drawn = (seconds: number | undefined, movedAt = 0, name: AsciiIconName = "globe") =>
  iconCells(name, { seconds, movedAt, pointer: undefined });
const widthOf = (cells: ReturnType<typeof drawn>) => {
  const columns = cells.map(({ column }) => column);
  return Math.max(...columns) - Math.min(...columns) + 1;
};

describe("ascii icon", () => {
  it.each(["globe", "mail", "settings"] as const)(
    "%s comes to rest as the still drawing",
    (name) => {
      // Long after it moved, and while the band of light is outside the icon.
      const places = (cells: ReturnType<typeof drawn>) =>
        cells.map(({ column, row }) => [column, row]);
      expect(places(drawn(36, 0, name))).toEqual(places(drawn(undefined, 0, name)));
    },
  );

  it.each(["globe", "mail", "settings"] as const)(
    "%s stays inside its grid as it moves",
    (name) => {
      for (let step = 0; step <= 60; step += 1) {
        const cells = drawn(10 + (step / 60) * 1.4, 10, name);
        expect(cells.length).toBeGreaterThan(0);
        expect(cells.every(({ column }) => column >= 0 && column < iconGrid.columns)).toBe(true);
      }
    },
  );

  it("turns, so it narrows on the way", () => {
    const widths = Array.from({ length: 30 }, (_, step) => widthOf(drawn(10 + step * 0.045, 10)));
    expect(Math.min(...widths)).toBeLessThan(widthOf(drawn(undefined)) / 2);
  });
});
