import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ContextMenuBasic } from "../src/demos/context-menu/basic";
import { ContextMenuCheckbox } from "../src/demos/context-menu/checkbox";

afterEach(cleanup);

describe("context menu demos", () => {
  it("opens the basic demo", async () => {
    render(<ContextMenuBasic />);
    fireEvent.contextMenu(screen.getByText("Right-click here"));
    expect(await screen.findByRole("menu")).toBeTruthy();
  });

  it("opens the checkbox demo and toggles its item", async () => {
    render(<ContextMenuCheckbox />);
    fireEvent.contextMenu(screen.getByText("Right-click here"));

    const item = await screen.findByRole("menuitemcheckbox", { name: "Wrap lines" });
    expect(item.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(item);
    fireEvent.contextMenu(screen.getByText("Right-click here"));
    const reopened = await screen.findByRole("menuitemcheckbox", { name: "Wrap lines" });
    expect(reopened.getAttribute("aria-checked")).toBe("false");
  });
});
