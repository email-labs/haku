import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cellSize, envelopeCells, poseAt, turnSeconds } from "../src/site/envelope-cells";
import { SpinningEnvelope } from "../src/site/spinning-envelope";

const size = { width: 360, height: 270 };
/** A full turn, sampled often enough to catch every attitude of the envelope. */
const turn = Array.from({ length: 200 }, (_, step) => poseAt((step / 200) * turnSeconds));
const facingFront = { yaw: 0, pitch: 0 };

describe("envelope drawing", () => {
  it("stays inside its area through a whole turn", () => {
    // Collected and asserted once: an expect per cell across the whole turn outruns the test timeout.
    const outside = turn.flatMap((pose) =>
      envelopeCells(size.width, size.height, pose).filter(
        ({ x, y }) =>
          x <= cellSize.width ||
          x >= size.width - cellSize.width ||
          y <= cellSize.height ||
          y >= size.height - cellSize.height,
      ),
    );
    expect(outside).toEqual([]);
  });

  it("does not vanish when seen edge on", () => {
    const cells = envelopeCells(size.width, size.height, { yaw: Math.PI / 2, pitch: 0 });
    const ys = cells.map((cell) => cell.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(size.height / 2);
  });

  it("seals the front, and not the back, with the mark and its open slot", () => {
    const sealed = (yaw: number) =>
      envelopeCells(size.width, size.height, { yaw, pitch: 0 }).filter((c) => c.char === "@");
    expect(sealed(Math.PI)).toHaveLength(0);
    // Down the middle of the mark: solid, then the slot, then solid again.
    const middle = envelopeCells(size.width, size.height, facingFront)
      .filter((c) => c.char === "@" && c.x === size.width / 2 + cellSize.width / 2)
      .map((c) => c.y);
    const gaps = middle.slice(1).filter((y, i) => y - (middle[i] ?? y) > cellSize.height);
    expect(gaps).toHaveLength(1);
  });

  it("spends little of its turn near edge on", () => {
    const edgeOn = turn.filter((pose) => Math.abs(Math.cos(pose.yaw)) < 0.25);
    expect(edgeOn.length / turn.length).toBeLessThan(0.12);
  });
});

/** jsdom has no canvas, media queries or observers. These stand-ins record what is drawn. */
const fillText = vi.fn();
let onScreen: (intersecting: boolean) => void = () => undefined;

function preferReducedMotion(reduce: boolean) {
  vi.stubGlobal("matchMedia", () => ({
    matches: reduce,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

describe("spinning envelope", () => {
  const requested = vi.fn(() => 1);
  const cancelled = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", requested);
    vi.stubGlobal("cancelAnimationFrame", cancelled);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          onScreen = (isIntersecting) => callback([{ isIntersecting }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    const context = { setTransform: vi.fn(), clearRect: vi.fn(), fillText };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as unknown as ReturnType<HTMLCanvasElement["getContext"]>,
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(size.width);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(size.height);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is hidden from assistive technology", () => {
    preferReducedMotion(false);
    const { container } = render(<SpinningEnvelope />);
    expect(container.querySelector("canvas")?.closest('[aria-hidden="true"]')).toBeTruthy();
  });

  it("animates only while on screen", () => {
    preferReducedMotion(false);
    render(<SpinningEnvelope />);
    onScreen(true);
    expect(requested).toHaveBeenCalledTimes(1);
    onScreen(false);
    expect(cancelled).toHaveBeenCalled();
    expect(requested).toHaveBeenCalledTimes(1);
  });

  it("draws one still frame under reduced motion", () => {
    preferReducedMotion(true);
    render(<SpinningEnvelope />);
    expect(fillText).toHaveBeenCalled();
    expect(requested).not.toHaveBeenCalled();
  });
});
