import { defineConfig } from "@playwright/test";

const setupSpecs = { setup: "setup.spec.ts", "setup-fast": "setup-fast.spec.ts" } as const;
/** `setup` goes through the whole journey in the browser, and `setup-fast` asks the API. */
const setup = process.env["HAKU_E2E_FAST_SETUP"] === "1" ? "setup-fast" : "setup";

/** Drives the console of the Compose install that `deploy/docker/test-console.sh` starts. */
export default defineConfig({
  testDir: "./e2e",
  forbidOnly: true,
  // Every test shares the one install, and setup runs once.
  workers: 1,
  projects: [
    // An install can be set up only once, so the other way to do it is not a project of this run.
    { name: setup, testMatch: setupSpecs[setup] },
    // Everything else needs the Administrator that setup creates.
    { name: "console", testIgnore: Object.values(setupSpecs), dependencies: [setup] },
  ],
  use: {
    baseURL: `http://localhost:${process.env["HAKU_CONSOLE_PORT"] ?? "8090"}`,
    reducedMotion: "reduce",
    trace: "retain-on-failure",
  },
});
