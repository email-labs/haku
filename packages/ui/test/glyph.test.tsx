import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Glyph, type GlyphName } from "@haku/ui/components/glyph";

afterEach(cleanup);

const pixelMarks = [
  "book-open",
  "chevron-down",
  "chevron-up",
  "chevrons-vertical",
  "copy",
  "eye",
  "eye-off",
  "filter",
  "globe",
  "grid",
  "home",
  "tray",
  "layout",
  "mail",
  "more-vertical",
  "moon",
  "refresh",
  "search",
  "settings",
  "sun",
  "trash",
] satisfies GlyphName[];

const characterMarks = [
  ["caret-left", "‹"],
  ["caret-right", "›"],
  ["check", "✓"],
  ["close", "×"],
  ["ellipsis", "…"],
  ["plus", "+"],
  ["minus", "-"],
  ["bracket-left", "["],
  ["bracket-right", "]"],
] satisfies [GlyphName, string][];

describe("Glyph", () => {
  it.each(pixelMarks)("renders %s as a decorative pixel icon", (name) => {
    const { container } = render(<Glyph name={name} />);
    const mark = container.querySelector("svg");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.querySelector("path")).toBeTruthy();
    expect(mark?.getAttribute("fill")).toBe("currentColor");
  });

  it.each(characterMarks)("renders %s as a decorative character", (name, character) => {
    const { container } = render(<Glyph name={name} />);
    const mark = container.querySelector("span");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.textContent).toBe(character);
  });

  it("keeps a 20px minimum on both axes with a smaller caller size", () => {
    const { container } = render(<Glyph name="search" className="size-4" />);
    const mark = container.querySelector("svg");
    expect(mark?.style.minWidth).toBe("20px");
    expect(mark?.style.minHeight).toBe("20px");
  });
});
