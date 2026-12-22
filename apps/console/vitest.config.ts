import { resolve } from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@haku\/ui\/((?:components|lib|hooks)\/.*)$/,
        replacement: resolve(import.meta.dirname, "../../packages/ui/src/$1"),
      },
    ],
  },
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
  },
});
