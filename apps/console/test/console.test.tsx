import { render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryHistory } from "@tanstack/react-router";
import { expect, test } from "vitest";
import { getRouter } from "../src/router";

test("the console opens at the root", async () => {
  const router = getRouter();
  router.update({ history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(<RouterProvider router={router} />);
  expect(await screen.findByRole("heading", { name: "Haku console" })).toBeDefined();
});
