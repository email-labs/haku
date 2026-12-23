/** The Storage step of first-run setup. */
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { test, vi } from "vitest";

import { makeOuterQueryClient } from "../src/queries";
import { noAnswers } from "../src/setup/answers";
import { SetupFlow } from "../src/setup/flow";

vi.stubGlobal("fetch", () =>
  Promise.resolve(Response.json({ setupComplete: false, signInMethods: [] })),
);

test("a limit above the largest that Haku takes says which one that is", async () => {
  const mailAccountDefault = { none: false, gigabytes: "9223372037" };
  render(
    <QueryClientProvider client={makeOuterQueryClient()}>
      <SetupFlow
        token="token"
        answers={{ ...noAnswers, name: "Ada", email: "ada@example.test", mailAccountDefault }}
        onChange={() => {}}
      />
    </QueryClientProvider>,
  );
  for (const name of ["Continue", "Continue", "Continue"]) {
    // oxlint-disable-next-line no-await-in-loop -- each step has a button of its own
    fireEvent.click(await screen.findByRole("button", { name }));
  }
  await screen.findByText("Enter 9,223,372,036 GB or less, or turn on Unlimited.");
});
