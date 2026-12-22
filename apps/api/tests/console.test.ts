/** The console and API share a listener. */
import { expect, test } from "bun:test";
import { startManagementApi } from "./management";

test("the console handles browser routes and leaves API paths to the server", async () => {
  const api = await startManagementApi();
  try {
    expect((await api.request({ path: "/healthz" })).status).toBe(200);
    for (const path of ["/v1/missing", "/billing/missing", "/api/auth/missing"]) {
      const response = await api.request({ path });
      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toContain("application/problem+json");
    }
    for (const path of ["/", "/setup/a.b"]) {
      const response = await api.request({ path });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("<title>Haku");
    }
  } finally {
    await api.dispose();
  }
});
