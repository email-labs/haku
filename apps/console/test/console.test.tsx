import { render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { expect, test } from "vitest";
import { getRouter } from "../src/router";

test("an address without a page says so and leads back to the console", async () => {
  const router = getRouter();
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: ["/nowhere"] }),
  });
  render(<RouterProvider router={router} />);
  const main = await screen.findByRole("main");
  expect(main.contains(screen.getByRole("heading", { name: "Page not found" }))).toBe(true);
  expect(screen.getByRole("link", { name: "Open the console" }).getAttribute("href")).toBe("/");
});
