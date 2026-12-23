import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@haku/ui/components/command";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

it("uses the command labels as selection values when decorative marks are present", () => {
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

it("announces that nothing matches, and moves only with the ordinary keys", () => {
  render(
    <Command label="Command palette">
      <CommandInput />
      <CommandList>
        <CommandItem>Domains</CommandItem>
        <CommandItem>Settings</CommandItem>
      </CommandList>
      <CommandEmpty>Nothing matches.</CommandEmpty>
    </Command>,
  );
  const field = screen.getByRole("combobox", { name: "Command palette" });
  const status = screen.getByRole("status");
  const selected = () => screen.getByRole("option", { selected: true }).textContent;
  expect(status.textContent).toBe("");

  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "k", ctrlKey: true });
  expect(selected()).toContain("Settings");

  fireEvent.change(field, { target: { value: "zzz" } });
  expect(screen.getByRole("status")).toBe(status);
  expect(status.textContent).toBe("Nothing matches.");
});

it("tells a screen reader which item is selected, also after typing", () => {
  render(
    <Command>
      <CommandInput />
      <CommandList>
        <CommandItem>Mail accounts</CommandItem>
        <CommandItem>Domains</CommandItem>
        <CommandItem>Settings</CommandItem>
      </CommandList>
    </Command>,
  );
  const field = screen.getByRole("combobox");
  const announced = () =>
    document.getElementById(field.getAttribute("aria-activedescendant") ?? "")?.textContent;
  expect(announced()).toBe("Mail accounts");
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(announced()).toBe("Domains");
  fireEvent.change(field, { target: { value: "set" } });
  expect(announced()).toBe("Settings");
  fireEvent.change(field, { target: { value: "zzz" } });
  expect(field.hasAttribute("aria-activedescendant")).toBe(false);
});
