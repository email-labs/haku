import { defineConfig } from "@playwright/test";

/** Drives the console of the Compose install that `deploy/docker/test-console.sh` starts. */
export default defineConfig({
  testDir: "./e2e",
  forbidOnly: true,
  // Every test shares the one install, and setup runs once.
  workers: 1,
  use: {
    baseURL: `http://localhost:${process.env["HAKU_CONSOLE_PORT"] ?? "8090"}`,
    reducedMotion: "reduce",
    trace: "retain-on-failure",
  },
});
