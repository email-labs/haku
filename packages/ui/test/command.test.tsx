import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  Command,
  CommandDialog,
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

it("announces that nothing matches", () => {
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
  expect(status.textContent).toBe("");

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

it("says nothing about an empty search before its items are known", () => {
  const html = renderToString(
    <Command>
      <CommandList>
        <CommandItem>Domains</CommandItem>
      </CommandList>
      <CommandEmpty>Nothing matches.</CommandEmpty>
    </Command>,
  );
  expect(html).toContain("<output");
  expect(html).toContain("Domains");
  expect(html).not.toContain("Nothing matches.");
});

const items = (
  <>
    <CommandInput />
    <CommandList>
      <CommandItem>Domains</CommandItem>
      <CommandItem>Settings</CommandItem>
    </CommandList>
  </>
);

/** The item selected after the arrow down and then Ctrl K, which is up in Vim. */
function selectedAfterCtrlK() {
  const field = screen.getByRole("combobox");
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "k", ctrlKey: true });
  return screen.getByRole("option", { selected: true }).textContent;
}

it("moves on Ctrl K inside a page, but not in the dialog that the shortcut opens", () => {
  const { unmount } = render(<Command>{items}</Command>);
  expect(selectedAfterCtrlK()).toBe("Domains");
  unmount();
  render(<CommandDialog open>{items}</CommandDialog>);
  expect(selectedAfterCtrlK()).toBe("Settings");
});
