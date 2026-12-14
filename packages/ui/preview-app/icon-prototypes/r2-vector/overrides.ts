// PROTOTYPE (#210) round 2: the hand edits where automatic snapping did not land. Pixels are [x, y].
import type { Edit } from "./raster";
import type { IconName } from "./source";

const block = (x0: number, y0: number, x1: number, y1: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) out.push([x, y]);
  return out;
};

export const OVERRIDES: Partial<Record<IconName, Partial<Record<16 | 20, Edit>>>> = {
  // The arrowhead at 16px and 20px: three strokes cannot fit into the snapped corner, so it is placed by hand.
  refresh: {
    16: {
      del: block(0, 1, 8, 5),
      add: [
        [7, 1],
        [5, 2],
        [6, 2],
        [7, 2],
        [8, 2],
        [4, 3],
        [7, 3],
        [3, 4],
        [3, 5],
      ],
    },
    20: {
      del: block(2, 1, 10, 6),
      add: [
        [8, 2],
        [5, 3],
        [6, 3],
        [7, 3],
        [8, 3],
        [9, 3],
        [4, 4],
        [8, 4],
        [4, 5],
        [4, 6],
      ],
    },
  },
};
