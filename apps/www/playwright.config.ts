import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4178";

/** Audits the production build served by Vite preview. */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: 2,
  use: { baseURL, reducedMotion: "reduce" },
  webServer: {
    command: "bun run preview --host 127.0.0.1 --port 4178 --strictPort",
    url: baseURL,
  },
});
