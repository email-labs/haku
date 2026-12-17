import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Glyph, type GlyphName } from "@haku/ui/components/glyph";

afterEach(cleanup);

const iconMarks = [
  "book-open",
  "check",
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
  ["close", "×"],
  ["ellipsis", "…"],
  ["plus", "+"],
  ["minus", "-"],
  ["bracket-left", "["],
  ["bracket-right", "]"],
] satisfies [GlyphName, string][];

describe("Glyph", () => {
  it.each(iconMarks)("renders %s as a decorative icon", (name) => {
    const { container } = render(<Glyph name={name} />);
    const mark = container.querySelector("svg");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.querySelector("path, circle, rect")).toBeTruthy();
    expect(mark?.getAttribute("fill")).toBe("currentColor");
  });

  it.each(characterMarks)("renders %s as a decorative character", (name, character) => {
    const { container } = render(<Glyph name={name} />);
    const mark = container.querySelector("span");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.textContent).toBe(character);
  });
});
