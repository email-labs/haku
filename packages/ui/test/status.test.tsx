import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Status } from "@haku/ui/components/status";
import { StatusGlyph, type StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";

const cases = {
  success: { state: "success", mark: "[]", color: "text-success" },
  error: { state: "error", mark: "[×]", color: "text-destructive" },
  warning: { state: "warning", mark: "[!]", color: "text-warning" },
  info: { state: "info", mark: "[i]", color: "text-info" },
  neutral: { state: "neutral", mark: "[·]", color: "text-muted-foreground" },
  loading: { state: "loading", mark: /^\[\p{Script=Braille}\]$/u, color: "text-warning" },
} satisfies {
  [State in StatusState]: { state: State; mark: string | RegExp; color: string };
};

describe("status presentations", () => {
  it.each(Object.values(cases))(
    "keeps the mark, label and indicator consistent for $state",
    ({ state, mark, color }) => {
      const markup = renderToStaticMarkup(
        <>
          <StatusGlyph state={state} />
          <StatusMark state={state}>Check result</StatusMark>
          <Status state={state}>Resource state</Status>
        </>,
      );
      const doc = new DOMParser().parseFromString(markup, "text/html");
      const glyphs = doc.querySelectorAll('[data-slot="status-glyph"]');
      expect(glyphs).toHaveLength(2);
      for (const glyph of glyphs) {
        expect(glyph.textContent).toMatch(mark);
        expect(glyph.classList.contains(color)).toBe(true);
        expect(glyph.getAttribute("aria-hidden")).toBe("true");
        expect(glyph.querySelector("svg") !== null).toBe(state === "success");
      }
      const inline = doc.querySelector('[data-slot="status-mark"]');
      expect(inline?.textContent).toContain("Check result");
      expect(inline?.classList.contains(color)).toBe(true);
      const indicator = doc.querySelector('[data-slot="status-indicator"]');
      expect(indicator?.classList.contains(color)).toBe(true);
      expect(indicator?.getAttribute("aria-hidden")).toBe("true");
      expect(indicator?.classList.contains("bg-current")).toBe(state !== "loading");
      expect(indicator?.classList.contains("status-glow")).toBe(
        state !== "neutral" && state !== "loading",
      );
      const spinner = indicator?.querySelector('[data-slot="spinner"]');
      if (state === "loading") {
        expect(spinner?.textContent).toMatch(/^\p{Script=Braille}$/u);
      } else {
        expect(spinner).toBeNull();
      }
      expect(doc.querySelector('[data-slot="badge"]')?.textContent).toContain("Resource state");
    },
  );
});
