import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { SidebarMenuButton, SidebarProvider } from "@haku/ui/components/sidebar";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("preserves the render element's label on an active link with a tooltip", () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );

  render(
    <SidebarProvider>
      <SidebarMenuButton
        isActive
        tooltip="Domains"
        render={(props) => (
          <a {...props} href="/domains">
            {props.children ?? "Domains"}
          </a>
        )}
      />
    </SidebarProvider>,
  );

  const link = screen.getByRole("link", { name: "Domains" });
  expect(link.getAttribute("aria-current")).toBe("page");
  expect(link.querySelector('[aria-hidden="true"]')).toBeTruthy();
});
