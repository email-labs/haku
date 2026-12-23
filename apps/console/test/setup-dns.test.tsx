import { DomainId, InstanceId, OrganizationId } from "@haku/id";
import type { Domain } from "@haku/sdk/management";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { makeOuterQueryClient } from "../src/queries";
import { noAnswers } from "../src/setup/answers";
import { SetupFlow } from "../src/setup/flow";

afterEach(() => vi.unstubAllGlobals());

// The browser test skips DNS, and an install is set up only once, so the other way is taken here.
test("a verified domain continues to the last step even though its MX record is missing", async () => {
  const id = DomainId.make();
  const instanceId = InstanceId.make();
  const domain = (status: Domain["status"]): Domain => ({
    id,
    instanceId,
    name: "example.test",
    status,
    isPrimary: true,
    requiredRecords: [
      {
        purpose: "ownership",
        type: "TXT",
        name: "_haku.example.test",
        expectedValue: "haku-verification=token",
        check: null,
      },
      {
        purpose: "mx",
        type: "MX",
        name: "example.test",
        expectedValue: "mx.example.test",
        check: { result: "missing", foundValue: null, checkedAt: "2026-12-22T12:00:00.000Z" },
      },
    ],
  });
  const answers: Record<string, () => Response> = {
    "GET /v1/status": () => Response.json({ setupComplete: false, signInMethods: [] }),
    "POST /v1/setup": () =>
      Response.json(
        {
          id: instanceId,
          organizationId: OrganizationId.make(),
          primaryDomain: { id, name: "example.test", status: "pending" },
        },
        { status: 201 },
      ),
    [`GET /v1/domains/${id}`]: () => Response.json(domain("pending")),
    [`POST /v1/domains/${id}/record-checks`]: () => Response.json(domain("admitted")),
  };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const { method, url } = new Request(input, init);
    return answers[`${method} ${new URL(url).pathname}`]?.() ?? new Response(null, { status: 404 });
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );

  render(
    <QueryClientProvider client={makeOuterQueryClient()}>
      <SetupFlow
        token="token"
        answers={{ ...noAnswers, name: "Ada", email: "ada@example.test", domain: "example.test" }}
        onChange={() => {}}
      />
    </QueryClientProvider>,
  );
  for (const name of ["Continue", "Continue", "Continue", "Set up Haku"]) {
    fireEvent.click(await screen.findByRole("button", { name }));
  }
  await screen.findByRole("list", { name: "Required records" });
  fireEvent.click(screen.getByRole("button", { name: "Check records" }));
  await screen.findByText(/example\.test is verified\. Its mail reaches this server once/);
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { name: "Haku is ready" });
  expect(screen.queryByText(/is not verified yet/)).toBeNull();
});
