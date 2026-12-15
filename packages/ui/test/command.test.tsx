import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { Command, CommandItem, CommandList } from "@haku/ui/components/command";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

it("uses the command labels as selection values when decorative marks are present", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  const onSelect = vi.fn();
  render(
    <Command value="Domains">
      <CommandList>
        <CommandItem onSelect={onSelect}>Domains</CommandItem>
        <CommandItem onSelect={onSelect} icon="plus">
          Add domain
        </CommandItem>
      </CommandList>
    </Command>,
  );

  fireEvent.click(screen.getByRole("option", { name: "Domains" }));
  fireEvent.click(screen.getByRole("option", { name: "Add domain" }));

  expect(onSelect.mock.calls).toEqual([["Domains"], ["Add domain"]]);
});
