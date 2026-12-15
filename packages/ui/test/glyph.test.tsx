import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Glyph, type GlyphName } from "@haku/ui/components/glyph";

afterEach(cleanup);

const marks: Record<GlyphName, string> = {
  "book-open": "pixel",
  "chevron-down": "pixel",
  "chevron-up": "pixel",
  "chevrons-vertical": "pixel",
  copy: "pixel",
  eye: "pixel",
  "eye-off": "pixel",
  filter: "pixel",
  globe: "pixel",
  grid: "pixel",
  home: "pixel",
  tray: "pixel",
  layout: "pixel",
  mail: "pixel",
  "more-vertical": "pixel",
  moon: "pixel",
  refresh: "pixel",
  search: "pixel",
  settings: "pixel",
  sun: "pixel",
  trash: "pixel",
  "caret-left": "‹",
  "caret-right": "›",
  check: "✓",
  close: "×",
  ellipsis: "…",
  plus: "+",
  "bracket-left": "[",
  "bracket-right": "]",
};

function isGlyphName(name: string): name is GlyphName {
  return Object.hasOwn(marks, name);
}

describe("Glyph", () => {
  it.each(Object.entries(marks))("renders %s as a decorative mark", (name, expected) => {
    expect(isGlyphName(name)).toBe(true);
    if (!isGlyphName(name)) return;
    const { container } = render(<Glyph name={name} />);
    const mark = container.firstElementChild;
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    if (expected === "pixel") {
      expect(mark?.localName).toBe("svg");
      expect(mark?.querySelector("path")).toBeTruthy();
      expect(mark?.getAttribute("fill")).toBe("currentColor");
      expect(Number(mark?.getAttribute("width"))).toBeGreaterThanOrEqual(20);
      expect(Number(mark?.getAttribute("height"))).toBeGreaterThanOrEqual(20);
    } else {
      expect(mark?.localName).toBe("span");
      expect(mark?.classList.contains("w-ch")).toBe(true);
      expect(mark?.getAttribute("data-glyph-character") ?? mark?.textContent).toBe(expected);
    }
  });
});
