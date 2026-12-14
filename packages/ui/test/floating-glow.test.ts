import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const components = join(import.meta.dirname, "../src/components");

// Every floating surface (a border and a popover fill over the page) carries the lit edge.
describe("floating surfaces", () => {
  it.each([
    "popover",
    "tooltip",
    "sonner",
    "dialog",
    "alert-dialog",
    "command",
    "dropdown-menu",
    "context-menu",
    "select",
    "combobox",
    "chart",
  ])("%s carries the lit edge", (name) => {
    expect(readFileSync(join(components, `${name}.tsx`), "utf8")).toContain("lit-edge-floating");
  });
});
